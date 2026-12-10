cordova.define("cordova-plugin-ynu-toast.ynuToast", function(require, exports, module) {
/* global cordova, module */
/**
 * 自定义插件 cordova-plugin-ynu-toast 的 JS 接口
 * 通过 plugin.xml 的 clobbers 注入为 cordova.plugins.ynuToast
 */
var exec = require('cordova/exec');

module.exports = {
    /**
     * 显示 Android 原生 Toast 提示
     * @param {string} msg 要显示的提示文字
     */
    show: function (msg) {
        exec(
            function () { /* 成功回调：无需处理 */ },
            function () { /* 失败回调：忽略 */ },
            'YnuToast',   // feature 名（与 plugin.xml 中一致）
            'show',       // action 名（与 Java execute 中一致）
            [msg]         // 参数数组
        );
    },

    /**
     * 把内容写入系统公共"下载"目录（MediaStore.Downloads）
     * 用于 CSV 导出、JSON 备份：导出后可在电脑上打开
     * @param {string} fileName      文件名，如 记账本导出-20261203.csv
     * @param {string} contentBase64 文件内容的 Base64 编码
     * @param {string} mimeType      MIME 类型，如 text/csv、application/json
     * @param {Function} success     成功回调，参数为文件 uri
     * @param {Function} error       失败回调
     */
    downloadToPublic: function (fileName, contentBase64, mimeType, success, error) {
        exec(
            success || function () {},
            error || function () {},
            'YnuToast',
            'downloadToPublic',
            [fileName, contentBase64, mimeType]
        );
    }
};

});
