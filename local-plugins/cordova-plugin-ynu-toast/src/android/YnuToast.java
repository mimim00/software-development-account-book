package org.ynu.toast;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.widget.Toast;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaPlugin;

import org.json.JSONArray;
import org.json.JSONException;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 云大记账本自定义插件：
 *   1. show(msg) —— Android 原生 Toast；
 *   2. downloadToPublic(fileName, contentBase64, mimeType)
 *      —— 通过 MediaStore.Downloads 把内容写入系统公共"下载"目录
 *        （解决 CSV/备份导出后"可电脑打开"，现代安卓必须走 MediaStore）。
 *
 * JS 调用方式：
 *   cordova.plugins.ynuToast.show("保存成功");
 *   cordova.plugins.ynuToast.downloadToPublic("a.csv", "base64...", "text/csv", ok, err);
 */
public class YnuToast extends CordovaPlugin {

    /** 动作名：显示 Toast */
    private static final String ACTION_SHOW = "show";
    /** 动作名：写入公共下载目录 */
    private static final String ACTION_DOWNLOAD_TO_PUBLIC = "downloadToPublic";

    /**
     * JS 端 exec 调用的入口
     * @param action          动作名
     * @param args            JS 传来的参数数组
     * @param callbackContext 回调上下文（success/error）
     */
    @Override
    public boolean execute(String action, JSONArray args, CallbackContext callbackContext)
            throws JSONException {
        if (ACTION_SHOW.equals(action)) {
            // 取第一个参数作为提示文字
            final String message = args.getString(0);
            // Toast 必须在 UI 线程显示，切换到主线程执行
            cordova.getActivity().runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(cordova.getActivity(), message, Toast.LENGTH_SHORT).show();
                }
            });
            callbackContext.success();
            return true;
        } else if (ACTION_DOWNLOAD_TO_PUBLIC.equals(action)) {
            // 参数：文件名、Base64 内容、MIME 类型
            final String fileName = args.getString(0);
            final String contentBase64 = args.getString(1);
            final String mimeType = args.getString(2);
            downloadToPublic(fileName, contentBase64, mimeType, callbackContext);
            return true;
        }
        return false; // 未识别的动作，交给父类处理
    }

    /**
     * 把 Base64 解码后的内容写入系统公共"下载"目录
     * Android 10(API 29)+ 走 MediaStore.Downloads；更旧系统直接写公共目录文件
     */
    private void downloadToPublic(final String fileName, final String contentBase64,
                                  final String mimeType, final CallbackContext callbackContext) {
        // 文件 IO 放到线程池，避免阻塞 Cordova 桥线程
        cordova.getThreadPool().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    byte[] data = android.util.Base64.decode(contentBase64, android.util.Base64.DEFAULT);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        // Android 10+：写入 MediaStore.Downloads（下载目录）
                        ContentResolver resolver = cordova.getContext().getContentResolver();
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                        values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (uri == null) {
                            callbackContext.error("MediaStore insert 失败");
                            return;
                        }
                        OutputStream out = resolver.openOutputStream(uri);
                        if (out == null) {
                            callbackContext.error("MediaStore openOutputStream 失败");
                            return;
                        }
                        out.write(data);
                        out.flush();
                        out.close();
                        callbackContext.success(uri.toString());
                    } else {
                        // 旧系统：直接写公共下载目录
                        File dir = Environment.getExternalStoragePublicDirectory(
                                Environment.DIRECTORY_DOWNLOADS);
                        if (!dir.exists() && !dir.mkdirs()) {
                            callbackContext.error("创建下载目录失败");
                            return;
                        }
                        File file = new File(dir, fileName);
                        FileOutputStream fos = new FileOutputStream(file);
                        fos.write(data);
                        fos.flush();
                        fos.close();
                        callbackContext.success("file://" + file.getAbsolutePath());
                    }
                } catch (Exception e) {
                    callbackContext.error("downloadToPublic 失败: " + e.getMessage());
                }
            }
        });
    }
}
