(function () {
  if (window.__FB_REPORT_BRIDGE_INSTALLED__) return;
  window.__FB_REPORT_BRIDGE_INSTALLED__ = true;

  const EXT_VERSION = '2.6.3';
  const REQ_CHANNEL = 'FB_REPORT_EXT';
  const RES_CHANNEL = 'FB_REPORT_EXT_RES';

  function postToPage(type, extra) {
    try {
      window.postMessage(
        Object.assign({ channel: RES_CHANNEL, type: type, version: EXT_VERSION }, extra || {}),
        '*'
      );
    } catch (e) {
      // Ignore postMessage failures on restricted frames
    }
  }

  postToPage('READY');
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      postToPage('READY');
    });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.channel !== REQ_CHANNEL) return;

    if (msg.type === 'PING') {
      postToPage('PONG', { requestId: msg.requestId || null });
      return;
    }

    if (msg.type === 'SCAN_URL') {
      chrome.runtime.sendMessage(
        {
          action: 'SCAN_URL',
          requestId: msg.requestId,
          url: msg.url,
          waitMs: Number(msg.waitMs) || 4000
        },
        function (response) {
          if (chrome.runtime.lastError) {
            postToPage('SCAN_RESULT', {
              requestId: msg.requestId,
              payload: {
                ok: false,
                errorCode: 'RUNTIME_ERROR',
                errorMessage: chrome.runtime.lastError.message || 'Lỗi kết nối background worker.'
              }
            });
            return;
          }
          postToPage('SCAN_RESULT', {
            requestId: msg.requestId,
            payload: response || { ok: false, errorCode: 'EMPTY_RESPONSE', errorMessage: 'Không nhận được phản hồi từ Extension.' }
          });
        }
      );
      return;
    }

    if (msg.type === 'SCAN_COMMENTS') {
      chrome.runtime.sendMessage(
        {
          action: 'SCAN_COMMENTS',
          requestId: msg.requestId,
          url: msg.url,
          waitMs: Number(msg.waitMs) || 4000,
          maxComments: Number(msg.maxComments) || 10000,
          includeReplies: msg.includeReplies !== false,
          focusTab: msg.focusTab !== false
        },
        function (response) {
          if (chrome.runtime.lastError) {
            postToPage('SCAN_COMMENTS_RESULT', {
              requestId: msg.requestId,
              payload: {
                ok: false,
                errorCode: 'RUNTIME_ERROR',
                errorMessage: chrome.runtime.lastError.message || 'Lỗi kết nối background worker.'
              }
            });
            return;
          }
          postToPage('SCAN_COMMENTS_RESULT', {
            requestId: msg.requestId,
            payload: response || { ok: false, errorCode: 'EMPTY_RESPONSE', errorMessage: 'Không nhận được phản hồi từ Extension.' }
          });
        }
      );
      return;
    }

    if (msg.type === 'SCAN_PAGE_POSTS') {
      chrome.runtime.sendMessage(
        {
          action: 'SCAN_PAGE_POSTS',
          requestId: msg.requestId,
          url: msg.url,
          waitMs: Number(msg.waitMs) || 4000,
          maxPosts: Number(msg.maxPosts) || 30,
          monthsBack: Number(msg.monthsBack) || 0,
          focusTab: msg.focusTab !== false
        },
        function (response) {
          if (chrome.runtime.lastError) {
            postToPage('SCAN_PAGE_POSTS_RESULT', {
              requestId: msg.requestId,
              payload: {
                ok: false,
                errorCode: 'RUNTIME_ERROR',
                errorMessage: chrome.runtime.lastError.message || 'Lỗi kết nối background worker.'
              }
            });
            return;
          }
          postToPage('SCAN_PAGE_POSTS_RESULT', {
            requestId: msg.requestId,
            payload: response || { ok: false, errorCode: 'EMPTY_RESPONSE', errorMessage: 'Không nhận được phản hồi từ Extension.' }
          });
        }
      );
      return;
    }

    if (msg.type === 'END_BATCH' || msg.type === 'ABORT_SCAN') {
      chrome.runtime.sendMessage({ action: msg.type }, function () {
        void chrome.runtime.lastError;
      });
    }
  });

  chrome.runtime.onMessage.addListener(function (message) {
    if (message && message.action === 'COMMENT_PROGRESS') {
      postToPage('COMMENT_PROGRESS', { payload: message });
    }
    if (message && message.action === 'PAGE_SCAN_PROGRESS') {
      postToPage('PAGE_SCAN_PROGRESS', { payload: message });
    }
  });
})();
