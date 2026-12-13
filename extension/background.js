let scannerTabId = null;
let commentRequesterTabId = null;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseCompactViews(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  if (!raw) return 0;
  const s = String(raw).replace(/\u00A0/g, ' ').trim().toLowerCase();
  const m = s.match(/([0-9]+(?:[.,][0-9]+)*)\s*(nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?(?![\p{L}])/iu);
  if (!m) return 0;
  let numStr = m[1];
  const unit = (m[2] || '').toLowerCase();
  let multiplier = 1;
  if (unit === 'k' || unit === 'n' || unit === 'nghìn' || unit === 'nghin') multiplier = 1000;
  else if (unit === 'tr' || unit === 'triệu' || unit === 'trieu' || unit === 'm') multiplier = 1000000;
  else if (unit === 'tỷ' || unit === 'ty' || unit === 'b') multiplier = 1000000000;
  if (multiplier > 1) {
    const lc = numStr.lastIndexOf(',');
    const ld = numStr.lastIndexOf('.');
    if (lc > -1 && ld > -1) {
      numStr = lc > ld ? numStr.replace(/\./g, '').replace(',', '.') : numStr.replace(/,/g, '');
    } else if (lc > -1) {
      numStr = numStr.replace(',', '.');
    }
    const v = parseFloat(numStr);
    return Number.isFinite(v) ? Math.max(0, Math.round(v * multiplier)) : 0;
  }
  const intV = parseInt(numStr.replace(/[.,]/g, ''), 10);
  return Number.isFinite(intV) ? Math.max(0, intV) : 0;
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&middot;/gi, '·')
    .replace(/&#xb7;/gi, '·')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch (e) { return _; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch (e) { return _; }
    });
}

async function fetchPublicVideoViews(primaryUrl, fallbackUrl) {
  const attempts = [];
  try {
    const rawList = [primaryUrl, fallbackUrl].filter(Boolean);
    if (rawList.length === 0) return { views: 0, attempts };

    const normWww = (u) => String(u).replace(/^https:\/\/(?:web|m|mbasic)\.facebook\.com/i, 'https://www.facebook.com');
    const candidates = [];
    const seenUrls = new Set();
    const addCandidate = (u) => {
      if (!u) return;
      const clean = String(u).trim();
      if (!seenUrls.has(clean)) {
        seenUrls.add(clean);
        candidates.push(clean);
      }
    };

    for (const u of rawList) addCandidate(normWww(u));
    const joined = rawList.join(' ');
    const idMatch = joined.match(/\/(?:reel|videos)\/(\d+)|[?&]v=(\d+)/i);
    const targetId = idMatch ? (idMatch[1] || idMatch[2]) : '';
    if (targetId) {
      addCandidate(`https://www.facebook.com/watch/?v=${targetId}`);
      if (/\/reel\//i.test(joined)) {
        addCandidate(`https://m.facebook.com/reel/${targetId}`);
      }
    }

    let bestViews = 0;

    for (const targetUrl of candidates.slice(0, 4)) {
      const att = { url: targetUrl, status: 0, htmlLen: 0, ogTitle: '', err: '' };
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      let html = '';
      try {
        const resp = await fetch(targetUrl, {
          credentials: 'omit',
          redirect: 'follow',
          signal: ctrl.signal,
          headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9'
          }
        });
        att.status = resp.status;
        if (resp.ok) {
          html = await resp.text();
          att.htmlLen = html.length;
        }
      } catch (e) {
        att.err = e && e.message ? e.message : 'fetch_err';
      } finally {
        clearTimeout(timer);
      }

      if (html) {
        if (targetId) {
          let idx = 0;
          while ((idx = html.indexOf(targetId, idx)) !== -1) {
            const win = html.slice(Math.max(0, idx - 3000), Math.min(html.length, idx + 4500));
            const rx = /"(?:play_count|video_view_count|unified_video_view_count|video_play_count|video_post_view_count|play_count_reduced)"\s*:\s*(\d+)/g;
            let m;
            while ((m = rx.exec(win)) !== null) {
              const val = parseInt(m[1], 10);
              if (Number.isFinite(val) && val > bestViews) bestViews = val;
            }
            const rxStr = /"(?:i18n_play_count|play_count_text)"\s*:\s*"([^"]+)"/g;
            while ((m = rxStr.exec(win)) !== null) {
              const val = parseCompactViews(m[1]);
              if (val > bestViews) bestViews = val;
            }
            idx += targetId.length;
          }
        }

        const viewRx = /([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?)\s*(?:views?|plays?|lượt xem|lượt phát)(?![\p{L}])/iu;
        const metaRx = /<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title|og:image:alt|twitter:image:alt)["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:title|twitter:title|og:image:alt|twitter:image:alt)["']/gi;
        let mm;
        while ((mm = metaRx.exec(html)) !== null) {
          const content = decodeHtmlEntities(mm[1] || mm[2] || '');
          if (!att.ogTitle) att.ogTitle = content.slice(0, 90);
          const vm = content.match(viewRx);
          if (vm) {
            const val = parseCompactViews(vm[1]);
            if (val > bestViews) bestViews = val;
          }
        }

        const titleM = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (titleM && titleM[1]) {
          const tDecoded = decodeHtmlEntities(titleM[1]);
          if (!att.ogTitle) att.ogTitle = tDecoded.slice(0, 90);
          const vm = tDecoded.match(viewRx);
          if (vm) {
            const val = parseCompactViews(vm[1]);
            if (val > bestViews) bestViews = val;
          }
        }
      }

      attempts.push(att);
      if (bestViews > 0) break;
    }

    return { views: bestViews, attempts };
  } catch (e) {
    return { views: 0, attempts };
  }
}

function navigateTabAndWait(tabId, url, isNewTab, timeoutMs, activeFocus) {
  return new Promise(async (resolve) => {
    let finished = false;
    let sawLoading = isNewTab;

    function cleanup(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(pollTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(result);
    }

    function onUpdated(updatedTabId, changeInfo) {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'loading' || changeInfo.url) {
        sawLoading = true;
      }
      if (sawLoading && changeInfo.status === 'complete') {
        cleanup(true);
      }
    }

    const timer = setTimeout(() => cleanup(false), timeoutMs);
    const pollTimer = setTimeout(async () => {
      try {
        const t = await chrome.tabs.get(tabId);
        if (t && t.status === 'complete' && t.url && t.url !== 'about:blank') {
          cleanup(true);
        }
      } catch (e) {
        cleanup(false);
      }
    }, 3000);

    chrome.tabs.onUpdated.addListener(onUpdated);

    try {
      if (!isNewTab) {
        await chrome.tabs.update(tabId, { url: url, active: !!activeFocus });
      }
    } catch (e) {
      cleanup(false);
    }
  });
}

async function openAndNavigateScannerTab(url, timeoutMs, activeFocus) {
  if (scannerTabId !== null) {
    try {
      await chrome.tabs.get(scannerTabId);
      if (activeFocus) {
        await chrome.tabs.update(scannerTabId, { active: true });
      }
      await navigateTabAndWait(scannerTabId, url, false, timeoutMs, activeFocus);
      return scannerTabId;
    } catch (e) {
      scannerTabId = null;
    }
  }
  const tab = await chrome.tabs.create({ url: url, active: !!activeFocus });
  scannerTabId = tab.id;
  await navigateTabAndWait(scannerTabId, url, true, timeoutMs, activeFocus);
  return scannerTabId;
}

async function executeScraperOnTab(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: tabId },
    files: ['scraper-facebook.js']
  });
  return results && results[0] ? results[0].result : null;
}

async function closeScannerTab() {
  if (scannerTabId !== null) {
    const idToClose = scannerTabId;
    scannerTabId = null;
    try {
      await chrome.tabs.remove(idToClose);
    } catch (e) {
      // Tab already closed
    }
  }
}

async function scanUrlInTab(url, waitMs) {
  try {
    const tabId = await openAndNavigateScannerTab(url, 25000);
    await delay(Math.max(1800, Number(waitMs) || 4000));

    let res = await executeScraperOnTab(tabId);

    // Retry once after extra hydration wait if all numeric metrics came back 0 without fatal blocker
    if (res && res.ok && res.data) {
      const d = res.data;
      const sum = (d.reactions || 0) + (d.comments || 0) + (d.shares || 0) + (d.viewPost || 0) + (d.viewVideo || 0);
      if (sum === 0) {
        await delay(2500);
        const retryRes = await executeScraperOnTab(tabId);
        if (retryRes && retryRes.ok) res = retryRes;
      }
    }

    if (!res) {
      return {
        ok: false,
        errorCode: 'NO_SCRIPT_RESULT',
        errorMessage: 'Không lấy được kết quả từ script trên tab Facebook.'
      };
    }

    if (res.ok && res.data && (res.data.postType === 'reels' || res.data.postType === 'video') && !(res.data.viewVideo > 0)) {
      const pubRes = await fetchPublicVideoViews(url, res.data.canonicalUrl);
      if (pubRes.views > 0) {
        res.data.viewVideo = pubRes.views;
      }
      if (res.debug) res.debug.publicViewsInfo = pubRes;
    }

    return res;
  } catch (err) {
    return {
      ok: false,
      errorCode: 'TAB_SCAN_ERROR',
      errorMessage: err && err.message ? err.message : 'Lỗi mở hoặc quét tab Facebook.'
    };
  }
}

async function scanCommentsInTab(url, opts, requesterTabId) {
  commentRequesterTabId = requesterTabId || null;
  const focusTab = opts.focusTab !== false;
  const maxComments = Number(opts.maxComments) || 10000;
  const maxDurationMs = maxComments >= 2000 ? 480000 : (maxComments >= 500 ? 300000 : 180000);

  try {
    const tabId = await openAndNavigateScannerTab(url, 25000, focusTab);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['scraper-graphql-tap.js'],
        world: 'MAIN'
      });
    } catch (tapErr) {
      // Passive tap is a booster; DOM collector continues even if tap injection fails
    }
    await delay(Math.max(2000, Number(opts.waitMs) || 4000));

    await chrome.scripting.executeScript({
      target: { tabId: tabId },
      func: (cOpts) => {
        window.__FB_COMMENT_SCAN_OPTS__ = cOpts;
      },
      args: [
        {
          maxComments,
          includeReplies: opts.includeReplies !== false,
          maxDurationMs
        }
      ]
    });

    const results = await chrome.scripting.executeScript({
      target: { tabId: tabId },
      files: ['scraper-comments.js']
    });
    const res = results && results[0] ? results[0].result : null;
    if (!res) {
      return {
        ok: false,
        errorCode: 'NO_COMMENT_RESULT',
        errorMessage: 'Không đọc được danh sách bình luận từ tab Facebook.'
      };
    }
    return res;
  } catch (err) {
    return {
      ok: false,
      errorCode: 'COMMENT_SCAN_ERROR',
      errorMessage: err && err.message ? err.message : 'Lỗi quét bình luận trên tab Facebook.'
    };
  } finally {
    if (focusTab && commentRequesterTabId) {
      try {
        await chrome.tabs.update(commentRequesterTabId, { active: true });
      } catch (e) {
        // Ignore if user closed the requester tab
      }
    }
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === scannerTabId) scannerTabId = null;
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.action) return false;

  if (message.action === 'SCAN_URL') {
    scanUrlInTab(message.url, message.waitMs).then(sendResponse);
    return true;
  }

  if (message.action === 'SCAN_COMMENTS') {
    const reqTabId = sender && sender.tab ? sender.tab.id : null;
    scanCommentsInTab(message.url, message, reqTabId).then(sendResponse);
    return true;
  }

  if (message.action === 'COMMENT_PROGRESS') {
    if (commentRequesterTabId) {
      try {
        chrome.tabs.sendMessage(commentRequesterTabId, message, () => {
          void chrome.runtime.lastError;
        });
      } catch (e) {}
    }
    return false;
  }

  if (message.action === 'END_BATCH' || message.action === 'ABORT_SCAN') {
    closeScannerTab().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.action === 'SCAN_ACTIVE_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const active = tabs && tabs[0];
      if (!active || !active.id) {
        sendResponse({ ok: false, errorCode: 'NO_ACTIVE_TAB', errorMessage: 'Không tìm thấy tab đang mở.' });
        return;
      }
      if (!/facebook\.com|fb\.watch/i.test(active.url || '')) {
        sendResponse({
          ok: false,
          errorCode: 'NOT_FACEBOOK',
          errorMessage: 'Tab hiện tại không phải trang Facebook. Hãy mở 1 bài viết/video/reel Facebook rồi bấm Quét lại.'
        });
        return;
      }
      try {
        const res = await executeScraperOnTab(active.id);
        if (res && res.ok && res.data && (res.data.postType === 'reels' || res.data.postType === 'video') && !(res.data.viewVideo > 0)) {
          const pubRes = await fetchPublicVideoViews(active.url, res.data.canonicalUrl || res.data.url);
          if (pubRes.views > 0) {
            res.data.viewVideo = pubRes.views;
          }
          if (res.debug) res.debug.publicViewsInfo = pubRes;
        }
        sendResponse(res || { ok: false, errorCode: 'EMPTY', errorMessage: 'Không đọc được dữ liệu.' });
      } catch (e) {
        sendResponse({ ok: false, errorCode: 'EXEC_ERR', errorMessage: e.message || 'Lỗi chạy scraper.' });
      }
    });
    return true;
  }

  return false;
});
