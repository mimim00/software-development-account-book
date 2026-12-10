/* ============================================================
   云大记账本 —— 设备能力封装层
   统一封装 Cordova 插件调用，每个方法都带"插件不存在时降级"处理，
   保证代码在普通浏览器打开预览时不会报错崩溃。
   涉及插件：
     cordova-plugin-ynu-toast       原生 Toast / 写入公共下载目录
     cordova-plugin-vibration       轻震动（可选）
     cordova-plugin-media           录音 / 播放
     cordova-plugin-camera          拍照 / 相册
     cordova-plugin-file            本地文件管理
     cordova-plugin-local-notification 预算预警本地通知
   ============================================================ */
'use strict';

var Plugins = (function () {

  /* ---------- 通用判断 ---------- */
  function hasCordova() { return !!window.cordova; }

  /* ---------- HTML toast（原生 Toast 不可用时的降级提示） ---------- */
  var _toastTimer = null;
  function htmlToast(msg) {
    var el = document.getElementById('html-toast');
    if (!el) { return; }
    el.textContent = msg;
    el.classList.add('show');
    if (_toastTimer) { clearTimeout(_toastTimer); }
    _toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  // 统一提示：优先原生 Toast，否则降级为页面内 HTML toast
  function toast(msg) {
    if (hasCordova() && window.cordova.plugins && window.cordova.plugins.ynuToast) {
      try { window.cordova.plugins.ynuToast.show(msg); return; } catch (e) { /* 降级 */ }
    }
    htmlToast(msg);
  }

  // 轻震动：插件不可用时静默跳过
  function vibrate() {
    if (navigator.vibrate) { try { navigator.vibrate(30); } catch (e) { /* 忽略 */ } }
  }

  /* ---------- 文件系统（cordova-plugin-file） ---------- */
  // 兼容 cordova-plugin-file 8.x：它移除了全局 resolveLocalFilesystemURL，
  // 这里用 requestFileSystem + 已知根目录前缀实现同等解析。
  // PERSISTENT=1（对应 dataDirectory），TEMPORARY=0（对应 cache/temp）
  function walkFs(dirEntry, parts, success, error) {
    if (!parts.length) { success(dirEntry); return; }
    var name = parts.shift();
    if (parts.length === 0) {
      dirEntry.getFile(name, { create: false }, success, error);
    } else {
      dirEntry.getDirectory(name, { create: false }, function (next) {
        walkFs(next, parts, success, error);
      }, error);
    }
  }

  function resolveFsURL(uri, success, error) {
    if (!hasCordova() || !window.cordova.file || !window.requestFileSystem) {
      (error || function () { })(new Error('文件插件不可用'));
      return;
    }
    var roots = [
      { prefix: window.cordova.file.dataDirectory, type: 1 },
      { prefix: window.cordova.file.cacheDirectory, type: 0 },
      { prefix: window.cordova.file.tempDirectory, type: 0 },
      { prefix: window.cordova.file.externalDataDirectory, type: 1 }
    ];
    var target = uri.replace(/\/+$/, '');
    for (var i = 0; i < roots.length; i++) {
      var prefix = roots[i].prefix.replace(/\/+$/, '');
      if (prefix && target.indexOf(prefix) === 0) {
        var rel = target.slice(prefix.length).replace(/^\//, '');
        window.requestFileSystem(roots[i].type, 0, function (fs) {
          if (!rel) { success(fs.root); return; }
          walkFs(fs.root, rel.split('/'), success, error);
        }, error);
        return;
      }
    }
    (error || function () { })(new Error('无法解析路径: ' + uri));
  }

  // 确保 dataDirectory 下的子目录存在，返回 DirectoryEntry
  function ensureDir(relDir) {
    return new Promise(function (resolve, reject) {
      if (!hasCordova() || !window.cordova.file || !window.requestFileSystem) {
        reject(new Error('文件插件不可用'));
        return;
      }
      resolveFsURL(window.cordova.file.dataDirectory, function (rootEntry) {
        if (!relDir) { resolve(rootEntry); return; }
        rootEntry.getDirectory(relDir, { create: true }, resolve, reject);
      }, reject);
    });
  }

  // 写入文本文件到 dataDirectory 下（相对路径，如 'export.csv'）
  function writeTextFile(relPath, content) {
    return new Promise(function (resolve, reject) {
      if (!hasCordova() || !window.cordova.file || !window.requestFileSystem) {
        reject(new Error('文件插件不可用'));
        return;
      }
      var idx = relPath.lastIndexOf('/');
      var dir = idx > 0 ? relPath.slice(0, idx) : '';
      var name = idx > 0 ? relPath.slice(idx + 1) : relPath;
      ensureDir(dir).then(function (dirEntry) {
        dirEntry.getFile(name, { create: true }, function (fileEntry) {
          fileEntry.createWriter(function (writer) {
            writer.onwriteend = function () { resolve(fileEntry); };
            writer.onerror = reject;
            writer.write(new Blob([content], { type: 'text/plain' }));
          }, reject);
        }, reject);
      }).catch(reject);
    });
  }

  // 删除 dataDirectory 下的文件（相对路径），失败静默
  function removeFile(relPath) {
    return new Promise(function (resolve) {
      if (!hasCordova() || !window.cordova.file || !window.requestFileSystem) { resolve(false); return; }
      resolveFsURL(window.cordova.file.dataDirectory, function (rootEntry) {
        rootEntry.getFile(relPath, { create: false }, function (fileEntry) {
          fileEntry.remove(function () { resolve(true); }, function () { resolve(false); });
        }, function () { resolve(false); });
      }, function () { resolve(false); });
    });
  }

  /* ---------- 语音备注（cordova-plugin-media） ---------- */
  var _media = null;          // 当前 Media 实例
  var _recording = false;     // 是否正在录音
  var _playing = false;       // 是否正在播放
  var _currentAudioPath = null; // 当前（表单中）录音文件路径

  function mediaAvailable() {
    return hasCordova() && typeof window.Media === 'function' && window.cordova.file;
  }

  // 生成新录音文件名 audio/rec_<时间戳>.m4a
  function newAudioPath() {
    return 'audio/rec_' + Date.now() + '.m4a';
  }
  // 相对路径 → 完整 file:// 路径
  function audioFullPath(relPath) {
    return window.cordova.file.dataDirectory + relPath;
  }

  // 开始录音：先确保 audio 目录存在
  function startRecord(relPath, onStatus) {
    return new Promise(function (resolve, reject) {
      if (!mediaAvailable()) { reject(new Error('当前环境不支持录音（需在 App 中运行）')); return; }
      ensureDir('audio').then(function () {
        try {
          var full = audioFullPath(relPath);
          _media = new window.Media(full,
            function () { /* 播放成功 */ _playing = false; if (onStatus) { onStatus(); } },
            function (err) { /* 播放错误 */ _playing = false; if (onStatus) { onStatus(); } });
          _media.startRecord();
          _recording = true;
          _currentAudioPath = relPath;
          resolve();
        } catch (e) { reject(e); }
      }).catch(reject);
    });
  }

  // 停止录音
  function stopRecord() {
    return new Promise(function (resolve) {
      if (_media && _recording) {
        try { _media.stopRecord(); } catch (e) { /* 忽略 */ }
        try { _media.release(); } catch (e) { /* 忽略 */ }
      }
      _recording = false;
      resolve();
    });
  }

  // 播放录音
  function playAudio(relPath, onStatus) {
    return new Promise(function (resolve, reject) {
      if (!mediaAvailable()) { reject(new Error('当前环境不支持播放录音')); return; }
      try {
        var full = audioFullPath(relPath);
        _media = new window.Media(full,
          function () { _playing = false; if (onStatus) { onStatus(); } },
          function (err) { _playing = false; if (onStatus) { onStatus(); } });
        _media.play();
        _playing = true;
        resolve();
      } catch (e) { reject(e); }
    });
  }

  // 停止播放
  function stopPlay() {
    if (_media && _playing) {
      try { _media.stop(); } catch (e) { /* 忽略 */ }
      try { _media.release(); } catch (e) { /* 忽略 */ }
    }
    _playing = false;
  }

  function isRecording() { return _recording; }
  function isPlaying() { return _playing; }
  function currentAudioPath() { return _currentAudioPath; }
  function resetAudio() { _currentAudioPath = null; }

  /* ---------- 图片凭证（cordova-plugin-camera + file） ---------- */
  function cameraAvailable() {
    return hasCordova() && navigator.camera;
  }

  // 拍照或从相册选择，复制到 dataDirectory/img/，返回相对路径
  function pickImage(sourceType, onProgress) {
    return new Promise(function (resolve, reject) {
      if (!cameraAvailable()) { reject(new Error('当前环境不支持拍照（需在 App 中运行）')); return; }
      navigator.camera.getPicture(
        function (tmpUri) {
          // 把临时文件复制到应用数据目录的 img/ 下（持久化）
          ensureDir('img').then(function (imgDir) {
            resolveFsURL(tmpUri, function (tmpEntry) {
              var newName = 'img_' + Date.now() + '.jpg';
              tmpEntry.copyTo(imgDir, newName, function (newEntry) {
                resolve('img/' + newName);
              }, reject);
            }, reject);
          }).catch(reject);
        },
        reject,
        {
          sourceType: sourceType,            // Camera.PictureSourceType.CAMERA / PHOTOLIBRARY
          destinationType: navigator.camera.DestinationType.FILE_URI,
          quality: 50,                        // 压缩质量 50%
          encodingType: navigator.camera.EncodingType.JPEG,
          correctOrientation: true
        }
      );
    });
  }

  // 取图片的完整 file:// URL（用于 <img> 预览）
  function imageUrl(relPath) {
    return window.cordova.file.dataDirectory + relPath;
  }

  // 读取 dataDirectory 下的文件为 base64 data-URI。
  // 说明：Android 10+ 的 WebView 渲染进程运行在隔离沙箱中，无法直接读取
  // 应用私有目录里的 file:// 图片（导致凭证预览不显示），改由文件插件的
  // 原生层读取文件内容后以 data: URI 交给 <img>，全版本兼容。
  function readFileAsDataURL(relPath) {
    return new Promise(function (resolve, reject) {
      if (!hasCordova() || !window.cordova.file || !window.requestFileSystem) {
        reject(new Error('文件插件不可用'));
        return;
      }
      ensureDir('').then(function (rootEntry) {
        rootEntry.getFile(relPath, { create: false }, function (fileEntry) {
          fileEntry.file(function (file) {
            var reader = new FileReader();
            reader.onloadend = function () { resolve(reader.result); };
            reader.onerror = function () { reject(new Error('读取图片失败')); };
            reader.readAsDataURL(file);
          }, reject);
        }, reject);
      }).catch(reject);
    });
  }

  /* ---------- 本地通知（cordova-plugin-local-notification） ---------- */
  function notifyAvailable() {
    return hasCordova() && window.cordova.plugins && window.cordova.plugins.notification &&
           window.cordova.plugins.notification.local;
  }

  // App 启动时申请通知权限（若插件提供该方法；Android 13+ 需要）
  function requestNotifyPermission() {
    if (!notifyAvailable()) { return; }
    var local = window.cordova.plugins.notification.local;
    if (typeof local.requestPermission === 'function') {
      try { local.requestPermission(); } catch (e) { /* 忽略 */ }
    }
  }

  // 发送一条预算提醒通知
  function sendNotify(title, text) {
    if (!notifyAvailable()) { return; }
    try {
      window.cordova.plugins.notification.local.schedule({
        id: Date.now() % 2147483647,
        title: title,
        text: text,
        trigger: { at: new Date(Date.now() + 1000) }   // 1 秒后触发
      });
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 写入系统公共下载目录（自定义插件扩展能力） ---------- */
  // 内容 → UTF-8 Base64（含中文支持）
  function toBase64(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code < 0xd800 || code >= 0xe000) {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      } else {
        // 代理对（emoji 等）
        i++;
        var cp = 0x10000 + ((code & 0x3ff) << 10) + (str.charCodeAt(i) & 0x3ff);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
                   0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      }
    }
    var bin = '';
    var CHUNK = 0x8000;
    for (var j = 0; j < bytes.length; j += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.slice(j, j + CHUNK));
    }
    return btoa(bin);
  }

  // 把内容写入系统"下载"目录（CSV/备份导出；电脑可访问）
  function downloadToPublic(fileName, content, mimeType) {
    return new Promise(function (resolve, reject) {
      if (hasCordova() && window.cordova.plugins && window.cordova.plugins.ynuToast &&
          typeof window.cordova.plugins.ynuToast.downloadToPublic === 'function') {
        try {
          window.cordova.plugins.ynuToast.downloadToPublic(
            fileName, toBase64(content), mimeType,
            function (uri) { resolve(uri); },
            function (err) { reject(new Error(err)); }
          );
        } catch (e) { reject(e); }
      } else {
        // 浏览器降级：触发本地下载
        try {
          var blob = new Blob(['\uFEFF' + content], { type: mimeType });
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          resolve('browser-download');
        } catch (e) { reject(e); }
      }
    });
  }

  return {
    hasCordova: hasCordova,
    toast: toast,
    vibrate: vibrate,
    htmlToast: htmlToast,
    // 文件
    ensureDir: ensureDir,
    writeTextFile: writeTextFile,
    removeFile: removeFile,
    // 语音
    mediaAvailable: mediaAvailable,
    newAudioPath: newAudioPath,
    audioFullPath: audioFullPath,
    startRecord: startRecord,
    stopRecord: stopRecord,
    playAudio: playAudio,
    stopPlay: stopPlay,
    isRecording: isRecording,
    isPlaying: isPlaying,
    currentAudioPath: currentAudioPath,
    resetAudio: resetAudio,
    // 图片
    cameraAvailable: cameraAvailable,
    pickImage: pickImage,
    imageUrl: imageUrl,
  readFileAsDataURL: readFileAsDataURL,
    // 通知
    requestNotifyPermission: requestNotifyPermission,
    sendNotify: sendNotify,
    // 公共下载
    downloadToPublic: downloadToPublic
  };
})();
