(async function () {
  const opts = Object.assign(
    { maxComments: 10000, includeReplies: true, maxDurationMs: 420000 },
    window.__FB_COMMENT_SCAN_OPTS__ || {}
  );
  const startTime = Date.now();

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function parseCompactNumber(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
    if (raw == null) return 0;
    let s = String(raw).trim().replace(/\u00A0/g, ' ').toLowerCase();
    if (!s) return 0;
    const m = s.match(/([0-9]+(?:[.,][0-9]+)*)\s*(nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?(?![\p{L}])/iu);
    if (!m) return 0;
    let numStr = m[1];
    const unit = (m[2] || '').toLowerCase();
    let multiplier = 1;
    if (unit === 'k' || unit === 'n' || unit === 'nghìn' || unit === 'nghin') multiplier = 1000;
    else if (unit === 'tr' || unit === 'triệu' || unit === 'trieu' || unit === 'm') multiplier = 1000000;
    else if (unit === 'tỷ' || unit === 'ty' || unit === 'b') multiplier = 1000000000;

    if (multiplier > 1) {
      const lastComma = numStr.lastIndexOf(',');
      const lastDot = numStr.lastIndexOf('.');
      if (lastComma > -1 && lastDot > -1) {
        numStr = lastComma > lastDot ? numStr.replace(/\./g, '').replace(',', '.') : numStr.replace(/,/g, '');
      } else if (lastComma > -1) {
        numStr = numStr.replace(',', '.');
      }
      const val = parseFloat(numStr);
      return Number.isFinite(val) ? Math.max(0, Math.round(val * multiplier)) : 0;
    }
    const intVal = parseInt(numStr.replace(/[.,]/g, ''), 10);
    return Number.isFinite(intVal) ? Math.max(0, intVal) : 0;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    try {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    } catch (e) {}
    if (el.offsetParent !== null) return true;
    try {
      const rects = el.getClientRects();
      return !!(rects && rects.length > 0);
    } catch (e) {
      return true;
    }
  }

  function triggerRealisticClick(el) {
    if (!el) return;
    try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (e) {}
    try {
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, view: window }));
      }
    } catch (e) {}
    try {
      if (typeof MouseEvent === 'function') {
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
      }
    } catch (e) {}
    try {
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, view: window }));
      }
    } catch (e) {}
    try {
      if (typeof MouseEvent === 'function') {
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
      }
    } catch (e) {}
    try { el.click(); } catch (e) {}
  }

  function isLoginDialog(dlg) {
    if (!dlg) return false;
    return !!dlg.querySelector('form[action*="login"], input[name="email"], input[name="pass"]');
  }

  function isCommentArticle(el, mainPostArticle) {
    if (!el || el === mainPostArticle) return false;
    if (el.getAttribute && el.getAttribute('role') !== 'article') return false;
    if (el.closest('aside, [role="complementary"]')) return false;
    const dlg = el.closest('[role="dialog"]');
    if (dlg && isLoginDialog(dlg)) return false;

    const aria = (el.getAttribute && el.getAttribute('aria-label')) || '';
    if (/^(?:comment|reply|bình luận|phản hồi|trả lời|câu trả lời)\b/i.test(aria.trim())) {
      return true;
    }

    if (mainPostArticle && mainPostArticle.contains(el) && el.querySelector('a[href*="comment_id="]')) {
      return true;
    }
    return false;
  }

  function checkBlockers() {
    const bodyText = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 6000);
    if (/\/checkpoint\//i.test(location.href || '')) {
      return { errorCode: 'CHECKPOINT', errorMessage: 'Facebook yêu cầu xác minh Checkpoint.' };
    }
    if (/(nội dung này hiện không hiển thị|this content isn['’]t available right now|an unknown error occurred)/i.test(bodyText)) {
      return { errorCode: 'UNAVAILABLE', errorMessage: 'Bài viết không công khai, sai link hoặc đã bị xoá.' };
    }
    const hasMain = !!document.querySelector('[role="main"], [role="article"], video');
    if ((/\/login/i.test(location.href || '') || !!document.querySelector('form[action*="login"]')) && !hasMain) {
      return { errorCode: 'LOGIN_WALL', errorMessage: 'Facebook yêu cầu đăng nhập để xem bình luận.' };
    }
    return null;
  }

  function dismissLoginDialogIfAny() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    for (const dlg of dialogs) {
      if (!isLoginDialog(dlg)) continue;
      const closeBtn = dlg.querySelector('[aria-label="Close"], [aria-label="Đóng"]');
      if (closeBtn) {
        try { closeBtn.click(); } catch (e) {}
      }
    }
  }

  function findScopeInfo() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    for (let i = dialogs.length - 1; i >= 0; i--) {
      const dlg = dialogs[i];
      if (isLoginDialog(dlg)) continue;
      const hasComments = Array.from(dlg.querySelectorAll('[role="article"]')).some((a) => isCommentArticle(a, null));
      if (hasComments || dlg.querySelector('[role="article"]')) {
        const topArt = dlg.querySelector('[role="article"]');
        if (topArt && !isCommentArticle(topArt, null)) {
          return { scope: topArt, mainPostArticle: topArt, scopeTag: 'dialog-article' };
        }
        return { scope: dlg, mainPostArticle: null, scopeTag: 'dialog' };
      }
    }

    const main = document.querySelector('[role="main"]') || document.body;
    if (!main) return { scope: document.body, mainPostArticle: null, scopeTag: 'body' };

    const articles = Array.from(main.querySelectorAll('[role="article"]'));
    let firstTopPost = null;
    for (const art of articles) {
      if (art.closest('aside, [role="complementary"]')) continue;
      if (isCommentArticle(art, null)) continue;
      const parentArt = art.parentElement ? art.parentElement.closest('[role="article"]') : null;
      if (parentArt) continue;
      firstTopPost = art;
      break;
    }

    if (firstTopPost) {
      const innerComments = Array.from(firstTopPost.querySelectorAll('[role="article"]')).filter((el) =>
        isCommentArticle(el, firstTopPost)
      );
      if (innerComments.length > 0) {
        return { scope: firstTopPost, mainPostArticle: firstTopPost, scopeTag: 'main-post-article' };
      }
      const parent = firstTopPost.parentElement;
      if (parent && parent !== main) {
        const topArticlesInParent = Array.from(parent.querySelectorAll('[role="article"]')).filter(
          (a) => !isCommentArticle(a, firstTopPost) && (!a.parentElement || !a.parentElement.closest('[role="article"]'))
        );
        if (topArticlesInParent.length <= 1) {
          return { scope: parent, mainPostArticle: firstTopPost, scopeTag: 'post-parent-wrapper' };
        }
      }
      return { scope: firstTopPost, mainPostArticle: firstTopPost, scopeTag: 'main-post-article' };
    }

    return { scope: main, mainPostArticle: null, scopeTag: 'main' };
  }

  function isInsideScopeOnly(el, scope, mainPostArticle) {
    if (!el || !scope || !scope.contains(el)) return false;
    if (el.closest('aside, [role="complementary"]')) return false;
    const dlg = el.closest('[role="dialog"]');
    if (dlg && isLoginDialog(dlg)) return false;
    if (mainPostArticle) {
      let cur = el;
      while (cur && cur !== scope && cur !== document.body) {
        if (
          cur !== mainPostArticle &&
          cur.getAttribute &&
          cur.getAttribute('role') === 'article' &&
          !isCommentArticle(cur, mainPostArticle)
        ) {
          return false;
        }
        cur = cur.parentElement;
      }
    }
    return true;
  }

  function getControlSearchRoot(scope, mainPostArticle) {
    if (!scope) return document.body;
    const dlg = scope.getAttribute && scope.getAttribute('role') === 'dialog'
      ? scope
      : (scope.closest ? scope.closest('[role="dialog"]') : null);
    if (dlg && !isLoginDialog(dlg)) {
      return dlg;
    }
    if (mainPostArticle && scope === mainPostArticle && scope.parentElement && scope.parentElement !== document.body) {
      const topOthers = Array.from(scope.parentElement.querySelectorAll('[role="article"]')).filter(
        (a) => a !== mainPostArticle && !isCommentArticle(a, mainPostArticle) && (!a.parentElement || !a.parentElement.closest('[role="article"]'))
      );
      if (topOthers.length === 0) {
        return scope.parentElement;
      }
    }
    return scope;
  }

  function isInsideAllowedRoot(el, root, mainPostArticle) {
    return isInsideScopeOnly(el, root, mainPostArticle);
  }

  function getCommentArticles(scope, mainPostArticle) {
    return Array.from(scope.querySelectorAll('[role="article"]')).filter(
      (el) => isInsideScopeOnly(el, scope, mainPostArticle) && isCommentArticle(el, mainPostArticle)
    );
  }

  function getButtonLabel(btn) {
    const t = (btn.innerText || btn.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) return t;
    return (btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  }

  function detectExpectedTotalComments(searchRoot, mainPostArticle) {
    let best = 0;

    // 1. Check Relay <script type="application/json"> matching current page token
    const urlStr = location.href || '';
    const tokens = [];
    const pfbid = urlStr.match(/pfbid[A-Za-z0-9]+/);
    if (pfbid) tokens.push(pfbid[0]);
    const idMatch = urlStr.match(/\/(?:posts|reel|videos)\/(\d+)|[?&](?:multi_permalinks|fbid|story_fbid|v)=(\d+)/i);
    if (idMatch) tokens.push(idMatch[1] || idMatch[2]);

    const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
    for (const sc of scripts) {
      const raw = sc.textContent || '';
      if (!raw || raw.length > 600000) continue;
      if (!/(?:total_comment_count|comment_rendering_instance|comment_count)/i.test(raw)) continue;
      if (tokens.length > 0 && !tokens.some((tok) => raw.includes(tok))) continue;
      const m = raw.match(/"total_comment_count"\s*:\s*(\d+)|"comment_rendering_instance"\s*:\s*\{[^}]*"total_count"\s*:\s*(\d+)/);
      if (m) {
        const val = parseInt(m[1] || m[2], 10);
        if (Number.isFinite(val) && val > best && val <= 5000000) {
          best = val;
        }
      }
    }

    // 2. Check visible UFI comment count buttons inside searchRoot
    const btns = Array.from((searchRoot || document).querySelectorAll('[role="button"], button, span[role="button"]'));
    for (const btn of btns) {
      if (searchRoot && !isInsideAllowedRoot(btn, searchRoot, mainPostArticle)) continue;
      const cmtArt = btn.closest('[role="article"]');
      if (cmtArt && isCommentArticle(cmtArt, mainPostArticle)) continue;
      const txt = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      const aria = (btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();

      for (const candidate of [txt, aria]) {
        if (!candidate || candidate.length > 80) continue;
        if (/(?:reply|phản hồi|trả lời|xem thêm|view more|most relevant|phù hợp nhất)/i.test(candidate)) continue;
        const m = candidate.match(/^([\d.,]+\s*(?:k|m|b|n|tr|nghìn|triệu)?)\s+(?:comments?|bình luận)$/i);
        if (m) {
          const val = parseCompactNumber(m[1]);
          if (val > best && val <= 5000000) best = val;
        }
      }
    }

    return best;
  }

  async function tryOpenCommentsIfZero(scope, mainPostArticle, searchRoot) {
    if (getCommentArticles(scope, mainPostArticle).length > 0) return;

    const isReel = /\/reel\//i.test(location.href || '') || !!document.querySelector('[data-pagelet="Reels"]');
    if (isReel) {
      const btns = Array.from(document.querySelectorAll('[role="button"][aria-label]'));
      for (const btn of btns) {
        const lbl = (btn.getAttribute('aria-label') || '').trim();
        if (/^(?:comment|bình luận)(?:\b|,|$)/i.test(lbl)) {
          triggerRealisticClick(btn);
          await sleep(1800);
          return;
        }
      }
    }

    const root = searchRoot || scope;
    const btns = Array.from(root.querySelectorAll('[role="button"], button'));
    for (const btn of btns) {
      if (!isInsideAllowedRoot(btn, root, mainPostArticle)) continue;
      const txt = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^[\d.,]+\s*(?:k|m|n|tr|nghìn|triệu)?\s+(?:comments?|bình luận)$/i.test(txt)) {
        triggerRealisticClick(btn);
        await sleep(1500);
        break;
      }
    }
  }

  function hasActiveSpinner(root) {
    if (!root) return false;
    const candidates = Array.from(root.querySelectorAll('[role="progressbar"], [aria-busy="true"]'));
    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      if (el.getAttribute('role') === 'progressbar') {
        if (
          el.hasAttribute('aria-valuenow') ||
          el.hasAttribute('aria-valuemax') ||
          el.hasAttribute('aria-valuemin') ||
          el.closest('video')
        ) {
          continue;
        }
        try {
          const r = el.getBoundingClientRect();
          if (r && r.width > 120 && r.height <= 24 && !(el.textContent || '').trim()) {
            continue;
          }
        } catch (e) {}
      }
      return true;
    }
    return false;
  }

  async function waitForSpinnerToSettle(root, maxMs) {
    const start = Date.now();
    await sleep(300);
    while (Date.now() - start < maxMs && hasActiveSpinner(root)) {
      await sleep(300);
    }
  }

  async function ensureAllCommentsFilter(scope, mainPostArticle, searchRoot) {
    const root = searchRoot || scope;
    const btns = Array.from(root.querySelectorAll('[role="button"], button, span[role="button"]'));

    // Check if already switched to All Comments
    for (const b of btns) {
      if (!isInsideAllowedRoot(b, root, mainPostArticle)) continue;
      const cmtArt = b.closest('[role="article"]');
      if (cmtArt && isCommentArticle(cmtArt, mainPostArticle)) continue;
      const lbl = getButtonLabel(b);
      if (!lbl || lbl.length > 140) continue;
      if (/^(?:all comments|tất cả bình luận)(?:$|\s|·|\(|:|–|-)/i.test(lbl)) {
        return { switched: true, label: lbl, alreadyAll: true };
      }
    }

    // Find current sort dropdown button (prefer aria-haspopup="menu" or shorter label)
    let filterBtn = null;
    for (const b of btns) {
      if (!isInsideAllowedRoot(b, root, mainPostArticle)) continue;
      const cmtArt = b.closest('[role="article"]');
      if (cmtArt && isCommentArticle(cmtArt, mainPostArticle)) continue;
      if (!isElementVisible(b)) continue;
      const lbl = getButtonLabel(b);
      if (!lbl || lbl.length > 140) continue;
      if (/(?:most relevant|top comments|newest|phù hợp nhất|bình luận phù hợp nhất|bình luận liên quan nhất|sắp xếp bình luận|liên quan nhất|hàng đầu|mới nhất)/i.test(lbl)) {
        filterBtn = b;
        if (b.getAttribute('aria-haspopup') === 'menu' || lbl.length <= 45) break;
      }
    }
    if (!filterBtn) return { switched: false, label: '' };

    try {
      triggerRealisticClick(filterBtn);

      const POPOVER_SEL = [
        '[role="menuitem"]',
        '[role="menuitemradio"]',
        '[role="option"]',
        '[role="menu"] [role="button"]',
        '[role="dialog"] [role="menuitem"]',
        '[role="dialog"] [role="button"]',
        '[role="dialog"] [tabindex="0"]',
        '[role="listbox"] [role="option"]'
      ].join(', ');
      const ALL_CMT_ITEM_RE = /(?:^|\n|\s)(?:all comments|tất cả bình luận)(?:$|\s|\n|·|\(|:|–|-)/i;

      let chosenItem = null;
      const pollStart = Date.now();
      while (Date.now() - pollStart < 2000) {
        await sleep(200);
        const candidates = Array.from(document.querySelectorAll(POPOVER_SEL)).filter((el) => {
          if (el === filterBtn || filterBtn.contains(el)) return false;
          const dlg = el.closest('[role="dialog"]');
          if (dlg && isLoginDialog(dlg)) return false;
          if (!isElementVisible(el)) return false;
          const t = (el.textContent || '').trim();
          if (!t || t.length > 260) return false;
          return ALL_CMT_ITEM_RE.test(t);
        });

        if (candidates.length > 0) {
          // Prefer innermost leaf matching candidate
          const leafCandidates = candidates.filter(
            (el) => !candidates.some((other) => other !== el && el.contains(other))
          );
          chosenItem = leafCandidates[0] || candidates[0];
          break;
        }
      }

      if (chosenItem) {
        triggerRealisticClick(chosenItem);
        await waitForSpinnerToSettle(root, 5000);
        await sleep(1000);
        return { switched: true, label: 'Tất cả bình luận' };
      }
    } catch (e) {}

    return { switched: false, label: '' };
  }

  function cleanPhotoPageUrl(rawHref) {
    if (!rawHref) return '';
    try {
      const u = new URL(String(rawHref), 'https://www.facebook.com');
      for (const k of Array.from(u.searchParams.keys())) {
        if (['fbclid', '__tn__', 'mibextid', 'rdid', 'ref'].includes(k) || k.startsWith('__cft__') || k.startsWith('utm_')) {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    } catch (e) {
      return String(rawHref);
    }
  }

  function extractDomCommentImages(art) {
    const out = [];
    const seen = new Set();
    if (!art) return out;

    const imgs = Array.from(art.querySelectorAll('img')).filter((img) => img.closest('[role="article"]') === art);
    for (const img of imgs) {
      const src = (img.getAttribute('src') || img.src || '').trim();
      if (!src || src.startsWith('data:image/svg')) continue;
      if (/(?:emoji\.php|\/images\/emoji|rsrc\.php|static\.xx\.fbcdn\.net\/images)/i.test(src)) continue;

      let photoUrl = '';
      const parentLink = img.closest('a[href]');
      if (parentLink && parentLink.closest('[role="article"]') === art) {
        const href = parentLink.href || parentLink.getAttribute('href') || '';
        if (/(?:\/photo|photo\.php|[?&]fbid=)/i.test(href)) {
          photoUrl = cleanPhotoPageUrl(href);
        } else if (parentLink.getAttribute('aria-hidden') === 'true') {
          continue;
        }
      }

      let w = Number(img.getAttribute('width')) || img.naturalWidth || img.width || 0;
      let h = Number(img.getAttribute('height')) || img.naturalHeight || img.height || 0;
      if (w === 0 && h === 0 && img.getBoundingClientRect) {
        try {
          const r = img.getBoundingClientRect();
          w = r.width || 0;
          h = r.height || 0;
        } catch (e) {}
      }
      if (!photoUrl && Math.max(w, h) < 60) continue;

      const fbidM = photoUrl.match(/[?&]fbid=(\d+)/i);
      const key = fbidM ? `fbid:${fbidM[1]}` : (photoUrl || src);
      if (seen.has(key)) continue;
      seen.add(key);

      out.push({
        src,
        photoUrl,
        alt: (img.getAttribute('alt') || '').trim()
      });
    }
    return out;
  }

  function extractSsrCommentAttachments(commentObj) {
    const out = [];
    const seen = new Set();
    if (!commentObj || !Array.isArray(commentObj.attachments)) return out;

    for (const att of commentObj.attachments) {
      if (!att || typeof att !== 'object') continue;
      const stAtt = att.style_type_renderer && att.style_type_renderer.attachment ? att.style_type_renderer.attachment : null;
      const nodes = [stAtt, att].filter(Boolean);
      for (const n of nodes) {
        const media = n.media || n.target || n;
        if (!media || typeof media !== 'object') continue;
        const src = (
          (media.photo_image && media.photo_image.uri) ||
          (media.image && media.image.uri) ||
          (media.fallback_image && media.fallback_image.uri) ||
          (media.preferred_thumbnail && media.preferred_thumbnail.image && media.preferred_thumbnail.image.uri) ||
          (media.thumbnailImage && media.thumbnailImage.uri) ||
          (typeof media.url === 'string' && /\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(media.url) ? media.url : '') ||
          ''
        ).trim();
        if (!src || src.startsWith('data:image/svg')) continue;
        if (/(?:emoji\.php|\/images\/emoji|rsrc\.php|static\.xx\.fbcdn\.net\/images)/i.test(src)) continue;

        let photoUrl = n.url || att.url || '';
        if (!photoUrl && media.id && /^\d+$/.test(String(media.id))) {
          photoUrl = `https://www.facebook.com/photo.php?fbid=${media.id}`;
        }
        photoUrl = photoUrl ? cleanPhotoPageUrl(photoUrl) : '';
        const fbidM = photoUrl.match(/[?&]fbid=(\d+)/i);
        const key = fbidM ? `fbid:${fbidM[1]}` : (photoUrl || src);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ src, photoUrl, alt: String(media.accessibility_caption || '').trim() });
      }
    }
    return out;
  }

  function mergeCommentImages(prevImgs, incImgs) {
    const map = new Map();
    for (const list of [prevImgs || [], incImgs || []]) {
      for (const it of list) {
        if (!it || !it.src) continue;
        const pUrl = it.photoUrl || '';
        const fbidM = pUrl.match(/[?&]fbid=(\d+)/i);
        const key = fbidM ? `fbid:${fbidM[1]}` : (pUrl || it.src);
        const ex = map.get(key);
        if (!ex) {
          map.set(key, { src: it.src, photoUrl: pUrl, alt: it.alt || '' });
        } else {
          if (!ex.photoUrl && pUrl) ex.photoUrl = pUrl;
          if (!ex.alt && it.alt) ex.alt = it.alt;
        }
      }
    }
    return Array.from(map.values());
  }

  function cleanProfileUrl(rawHref) {
    if (!rawHref) return '';
    try {
      const u = new URL(rawHref, 'https://www.facebook.com');
      const stripKeys = ['comment_id', 'reply_comment_id', 'fbclid', '__tn__', 'mibextid', 'rdid', 'ref', 'notif_id', 'notif_t'];
      for (const k of Array.from(u.searchParams.keys())) {
        if (stripKeys.includes(k) || k.startsWith('__cft__') || k.startsWith('utm_')) {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    } catch (e) {
      return rawHref;
    }
  }

  function decodeCommentIdToken(raw) {
    const candidate = String(raw || '').trim();
    if (!candidate) return '';
    if (/^\d+$/.test(candidate)) return candidate;

    // Decode Facebook Base64 IDs e.g. Y29tbWVudDoxMjM0NV82Nzg5MA== -> comment:12345_67890 -> 67890
    if (/^[A-Za-z0-9+/=_-]+$/.test(candidate) && candidate.length >= 8) {
      try {
        const b64 = candidate.replace(/-/g, '+').replace(/_/g, '/');
        const decoded = atob(b64);
        const m = decoded.match(/comment:\d+[_:](\d+)|:(\d+)$/);
        if (m) return m[1] || m[2];
      } catch (e) {}
    }

    return candidate;
  }

  function formatYMDHM(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    if (isNaN(d.getTime())) return '';
    const pad = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function parseFacebookFullDateLabel(str) {
    const raw = String(str || '').replace(/\u00A0/g, ' ').trim();
    if (!raw || raw.length > 80) return null;

    const vi = raw.match(/(\d{1,2})\s+tháng\s+(\d{1,2})(?:[,\s]+(\d{4}))?(?:\s+lúc\s+(\d{1,2}):(\d{2}))/i) ||
               raw.match(/(\d{1,2})\s+tháng\s+(\d{1,2})[,\s]+(\d{4})\b/i);
    if (vi) {
      const day = parseInt(vi[1], 10);
      const mon = parseInt(vi[2], 10) - 1;
      const year = vi[3] ? parseInt(vi[3], 10) : new Date(startTime).getFullYear();
      const hh = vi[4] ? parseInt(vi[4], 10) : 12;
      const mm = vi[5] ? parseInt(vi[5], 10) : 0;
      const ms = new Date(year, mon, day, hh, mm).getTime();
      if (Number.isFinite(ms) && ms > 0) {
        return { timestamp: formatYMDHM(ms), createdTimeMs: ms };
      }
    }

    if (/(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/i.test(raw) && /\d{4}|\bat\b/i.test(raw)) {
      const normalized = raw
        .replace(/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s*/i, '')
        .replace(/\s+at\s+/i, ' ');
      const ms = Date.parse(normalized);
      if (Number.isFinite(ms) && ms > 0) {
        return { timestamp: formatYMDHM(ms), createdTimeMs: ms };
      }
    }
    return null;
  }

  function extractNormalizedCommentId(commentUrl, rawId) {
    let candidate = '';
    if (commentUrl && typeof commentUrl === 'string') {
      try {
        const u = new URL(commentUrl, 'https://www.facebook.com');
        candidate = u.searchParams.get('reply_comment_id') || u.searchParams.get('comment_id') || '';
      } catch (e) {
        const m = commentUrl.match(/reply_comment_id=([^&#]+)|comment_id=([^&#]+)/i);
        if (m) candidate = decodeURIComponent(m[1] || m[2] || '');
      }
    }
    if (!candidate && rawId) {
      candidate = String(rawId).trim();
    }
    return decodeCommentIdToken(candidate);
  }

  function extractParentCommentId(commentUrl, rawParentId) {
    let candidate = '';
    if (commentUrl && typeof commentUrl === 'string' && commentUrl.includes('reply_comment_id=')) {
      try {
        const u = new URL(commentUrl, 'https://www.facebook.com');
        candidate = u.searchParams.get('comment_id') || '';
      } catch (e) {
        const m = commentUrl.match(/[?&]comment_id=([^&#]+)/i);
        if (m) candidate = decodeURIComponent(m[1] || '');
      }
    }
    if (!candidate && rawParentId) {
      candidate = String(rawParentId).trim();
    }
    return decodeCommentIdToken(candidate);
  }

  function estimateTimestampMs(timestampStr, explicitMs, baseNowMs) {
    const exp = Number(explicitMs);
    if (Number.isFinite(exp) && exp > 0) return exp;
    const raw = String(timestampStr || '').replace(/\u00A0/g, ' ').trim();
    if (!raw) return 0;

    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      const parsed = Date.parse(raw.replace(' ', 'T'));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }

    const now = Number(baseNowMs) > 0 ? Number(baseNowMs) : Date.now();
    const s = raw.toLowerCase().trim();

    if (/^(?:just now|vừa xong|a few seconds(?:\s+ago)?|vài giây(?:\s+trước)?)$/i.test(s)) {
      return now;
    }

    const rel = s.match(/^(?:about\s+|khoảng\s+)?(\d+|an?|một)\s*(giây|giay|s|sec(?:onds?)?|phút|phut|p|min(?:utes?)?|m|giờ|gio|tiếng|h|hrs?|hours?|ngày|ngay|d|days?|tuần|tuan|w|wks?|weeks?|tháng|thang|mos?|months?|năm|nam|y|yrs?|years?)(?:\s*(?:ago|trước))?$/i);
    if (rel) {
      const nRaw = rel[1].toLowerCase();
      const n = (nRaw === 'a' || nRaw === 'an' || nRaw === 'một') ? 1 : parseInt(nRaw, 10);
      if (Number.isFinite(n) && n >= 0) {
        const u = rel[2].toLowerCase();
        let unitMs = 0;
        if (/^(?:giây|giay|s|sec)/.test(u)) unitMs = 1000;
        else if (/^(?:phút|phut|p|min|m)$/.test(u) || u.startsWith('min')) unitMs = 60000;
        else if (/^(?:giờ|gio|tiếng|h|hr|hour)/.test(u)) unitMs = 3600000;
        else if (/^(?:ngày|ngay|d|day)/.test(u)) unitMs = 86400000;
        else if (/^(?:tuần|tuan|w|wk|week)/.test(u)) unitMs = 7 * 86400000;
        else if (/^(?:tháng|thang|mo)/.test(u)) unitMs = 30 * 86400000;
        else if (/^(?:năm|nam|y|yr|year)/.test(u)) unitMs = 365 * 86400000;
        if (unitMs > 0) return Math.max(1, now - n * unitMs);
      }
    }

    const viCal = s.match(/^(?:ngày\s+)?(\d{1,2})\s+tháng\s+(\d{1,2})(?:[,\s]+(\d{4}))?(?:\s+lúc\s+(\d{1,2}):(\d{2}))?/i);
    if (viCal) {
      const day = parseInt(viCal[1], 10);
      const mon = parseInt(viCal[2], 10) - 1;
      const year = viCal[3] ? parseInt(viCal[3], 10) : new Date(now).getFullYear();
      const hh = viCal[4] ? parseInt(viCal[4], 10) : 12;
      const mm = viCal[5] ? parseInt(viCal[5], 10) : 0;
      const dt = new Date(year, mon, day, hh, mm).getTime();
      if (Number.isFinite(dt) && dt > 0) return dt;
    }

    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (dmy) {
      const day = parseInt(dmy[1], 10);
      const mon = parseInt(dmy[2], 10) - 1;
      let year = parseInt(dmy[3], 10);
      if (year < 100) year += 2000;
      const hh = dmy[4] ? parseInt(dmy[4], 10) : 12;
      const mm = dmy[5] ? parseInt(dmy[5], 10) : 0;
      const dt = new Date(year, mon, day, hh, mm).getTime();
      if (Number.isFinite(dt) && dt > 0) return dt;
    }

    return 0;
  }

  function compareNumericIdAsc(a, b) {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!/^\d+$/.test(sa) || !/^\d+$/.test(sb)) return 0;
    if (sa.length !== sb.length) return sa.length - sb.length;
    if (sa < sb) return -1;
    if (sa > sb) return 1;
    return 0;
  }

  function parseAriaMeta(aria) {
    const s = String(aria || '').trim();
    const isReply = /^(?:reply\b|phản hồi|trả lời|câu trả lời)/i.test(s);
    const timeMatch = s.match(/\s+((?:about\s+)?(?:\d+|an?|một)\s*(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|giây|phút|giờ|ngày|tuần|tháng|năm)\s*(?:ago|trước)|just now|vừa xong|a few seconds ago|vài giây trước)$/i);
    const relTime = timeMatch ? timeMatch[1].trim() : '';
    let body = timeMatch ? s.slice(0, s.length - timeMatch[0].length).trim() : s;

    const replyTo = '';
    const replyToEn = body.match(/^reply by\s+(.+?)\s+to\s+(.+?)['’]s\s+comment$/i);
    if (replyToEn) {
      return { authorName: replyToEn[1].trim(), replyTo: replyToEn[2].trim(), relTime, isReply: true };
    }
    const replyToVi = body.match(/^(?:phản hồi|trả lời)\s+(?:của|dưới tên)\s+(.+?)\s+(?:cho|về|tới|đến)\s+bình luận của\s+(.+)$/i);
    if (replyToVi) {
      return { authorName: replyToVi[1].trim(), replyTo: replyToVi[2].trim(), relTime, isReply: true };
    }

    body = body
      .replace(/^(?:comment by|reply by|bình luận dưới tên|bình luận của|phản hồi dưới tên|phản hồi của|trả lời dưới tên|trả lời bình luận của|trả lời của)\s+/i, '')
      .trim();

    return { authorName: body, replyTo, relTime, isReply };
  }

  function extractTextWithEmojis(node) {
    if (!node) return '';
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        out += child.nodeValue || '';
      } else if (child.nodeType === 1) {
        const tag = child.tagName ? child.tagName.toUpperCase() : '';
        if (tag === 'BR') {
          out += '\n';
        } else if (tag === 'IMG') {
          const alt = child.getAttribute('alt');
          if (alt) out += alt;
        } else if (child.getAttribute && child.getAttribute('role') === 'button') {
          const bTxt = (child.textContent || '').trim();
          if (!/^(?:see more|xem thêm)$/i.test(bTxt)) {
            out += extractTextWithEmojis(child);
          }
        } else {
          out += extractTextWithEmojis(child);
        }
      }
    }
    return out;
  }

  function extractCommentItem(art, postUrl, postPageName) {
    const aria = (art.getAttribute('aria-label') || '').trim();
    const ariaMeta = parseAriaMeta(aria);
    const parentArt = art.parentElement ? art.parentElement.closest('[role="article"]') : null;
    const isNestedReply = !!(parentArt && isCommentArticle(parentArt, null));

    let authorName = '';
    let authorUrl = '';
    let timestamp = '';
    let commentUrl = '';

    const links = Array.from(art.querySelectorAll('a[href]')).filter((a) => a.closest('[role="article"]') === art);

    for (const a of links) {
      if (a.closest('ul')) continue;
      const href = a.href || a.getAttribute('href') || '';
      if (
        !href ||
        href === '#' ||
        href.includes('/posts/') ||
        href.includes('/permalink/') ||
        href.includes('/hashtag/') ||
        href.includes('/photo') ||
        href.includes('photo.php') ||
        href.includes('fbid=')
      ) {
        continue;
      }
      if (a.getAttribute('aria-hidden') === 'true') {
        if (!authorUrl) authorUrl = cleanProfileUrl(href);
        continue;
      }
      const txt = (a.textContent || '').trim();
      if (txt && txt.length <= 100) {
        authorName = txt;
        authorUrl = cleanProfileUrl(href);
        break;
      }
    }

    if (!authorName) authorName = ariaMeta.authorName;

    let exactDateMs = 0;
    for (const a of links) {
      const href = a.href || a.getAttribute('href') || '';
      if (
        href.includes('reply_comment_id=') ||
        (a.closest('ul') && href.includes('comment_id=')) ||
        ((href.includes('/posts/') || href.includes('/videos/') || href.includes('/reel/')) && href.includes('comment_id='))
      ) {
        commentUrl = href;
        const txt = (a.textContent || '').trim();
        const aAria = (a.getAttribute('aria-label') || '').trim();
        const aTitle = (a.getAttribute('title') || '').trim();
        const fullParsed = parseFacebookFullDateLabel(aAria) || parseFacebookFullDateLabel(aTitle) || parseFacebookFullDateLabel(txt);
        if (fullParsed) {
          timestamp = fullParsed.timestamp;
          exactDateMs = fullParsed.createdTimeMs;
        } else {
          timestamp = txt || aAria;
        }
        break;
      }
    }
    if (!timestamp) timestamp = ariaMeta.relTime || '';

    const isReply = ariaMeta.isReply || isNestedReply || commentUrl.includes('reply_comment_id=');

    let commentText = '';
    const styledBodies = Array.from(art.querySelectorAll('div[dir="auto"][style*="text-align"]')).filter(
      (el) => el.closest('[role="article"]') === art && !el.closest('ul') && !el.closest('[role="button"]')
    );
    if (styledBodies.length > 0) {
      commentText = styledBodies
        .map((el) => extractTextWithEmojis(el).trim())
        .filter(Boolean)
        .join('\n');
    } else {
      const dirNodes = Array.from(art.querySelectorAll('[dir="auto"]')).filter(
        (dn) => dn.closest('[role="article"]') === art && !dn.closest('[role="button"]') && !dn.closest('ul')
      );
      const parts = [];
      for (const dn of dirNodes) {
        if (dn.querySelector('[dir="auto"]')) continue;
        if (dn.closest('a') && (dn.closest('a').textContent || '').trim() === authorName) continue;
        const txt = extractTextWithEmojis(dn).trim();
        if (!txt || txt === authorName) continue;
        if (/^(?:like|reply|share|thích|phản hồi|chia sẻ|edited|đã chỉnh sửa|author|tác giả|top fan|fan cứng|\d+[hmwdy]|just now|vừa xong|a few seconds(?:\s+ago)?|vài giây(?:\s+trước)?)$/i.test(txt)) {
          continue;
        }
        if (/^(?:about\s+|khoảng\s+)?(?:\d+|an?|một)\s*(?:giây|giay|s|sec(?:onds?)?|phút|phut|p|min(?:utes?)?|m|giờ|gio|tiếng|h|hrs?|hours?|ngày|ngay|d|days?|tuần|tuan|w|wks?|weeks?|tháng|thang|mos?|months?|năm|nam|y|yrs?|years?)(?:\s*(?:ago|trước))?$/i.test(txt)) {
          continue;
        }
        if (!parts.includes(txt)) parts.push(txt);
      }
      commentText = parts.join('\n').trim();
    }

    let reactions = 0;
    const reactNodes = Array.from(art.querySelectorAll('[aria-label]')).filter(
      (rn) => rn.closest('[role="article"]') === art
    );
    for (const rn of reactNodes) {
      const lbl = (rn.getAttribute('aria-label') || '').trim();
      if (/(reaction|reactions|cảm xúc|lượt thích)/i.test(lbl) && /\d/.test(lbl)) {
        const val = parseCompactNumber(lbl);
        if (val > reactions) reactions = val;
      }
    }

    const commentId = extractNormalizedCommentId(commentUrl, '');
    let parentCommentId = isReply ? extractParentCommentId(commentUrl, '') : '';
    let replyToFallback = ariaMeta.replyTo || '';

    if (isReply && (!parentCommentId || !replyToFallback) && isNestedReply && parentArt) {
      const pUrlEl = parentArt.querySelector('a[href*="comment_id="]');
      if (!parentCommentId && pUrlEl) {
        parentCommentId = extractNormalizedCommentId(pUrlEl.href || pUrlEl.getAttribute('href') || '', '');
      }
      if (!replyToFallback) {
        const pAria = parseAriaMeta(parentArt.getAttribute('aria-label') || '');
        if (pAria.authorName) replyToFallback = pAria.authorName;
      }
    }

    if (isReply && (!parentCommentId || !replyToFallback)) {
      let sib = art.previousElementSibling;
      let stepsBack = 0;
      while (sib && stepsBack < 40) {
        stepsBack++;
        if (sib.getAttribute && sib.getAttribute('role') === 'article' && isCommentArticle(sib, null)) {
          const sAria = parseAriaMeta(sib.getAttribute('aria-label') || '');
          const sLink = sib.querySelector('a[href*="comment_id="]');
          const sHref = sLink ? (sLink.href || sLink.getAttribute('href') || '') : '';
          const sIsReply = sAria.isReply || sHref.includes('reply_comment_id=');
          if (!sIsReply) {
            if (!parentCommentId && sHref) {
              parentCommentId = extractNormalizedCommentId(sHref, '');
            }
            if (!replyToFallback && sAria.authorName) {
              replyToFallback = sAria.authorName;
            }
            break;
          }
        }
        sib = sib.previousElementSibling;
      }
    }

    const images = extractDomCommentImages(art);

    return {
      commentId,
      parentCommentId,
      postUrl,
      postPageName,
      authorName: authorName || 'Người dùng Facebook',
      authorUrl,
      commentText,
      images,
      isReply,
      replyTo: replyToFallback,
      reactions,
      timestamp,
      timestampExact: isExactTimestamp(timestamp),
      createdTimeMs: estimateTimestampMs(timestamp, exactDateMs, startTime),
      commentUrl: commentUrl || postUrl,
      source: 'dom'
    };
  }

  function isExactTimestamp(ts) {
    return /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}|^\d{4}-\d{2}-\d{2}T/.test(String(ts || '').trim());
  }

  function buildCommentSig(item) {
    const auth = String(item.authorName || '').toLowerCase().trim();
    const txt = String(item.commentText || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    return `${auth}::${txt}::${!!item.isReply}`;
  }

  function mergeItems(prev, incoming) {
    const prevTxt = (prev.commentText || '').trim();
    const incTxt = (incoming.commentText || '').trim();
    if (incTxt.length > prevTxt.length || (/(\.\.\.|…)$/.test(prevTxt) && incTxt.length >= prevTxt.length && !/(\.\.\.|…)$/.test(incTxt))) {
      prev.commentText = incoming.commentText;
    }
    prev.images = mergeCommentImages(prev.images, incoming.images);
    if ((incoming.reactions || 0) > (prev.reactions || 0)) {
      prev.reactions = incoming.reactions;
    }
    if (!prev.authorUrl && incoming.authorUrl) prev.authorUrl = incoming.authorUrl;
    if (!prev.replyTo && incoming.replyTo) prev.replyTo = incoming.replyTo;
    if (!prev.parentCommentId && incoming.parentCommentId) prev.parentCommentId = incoming.parentCommentId;
    if (isExactTimestamp(incoming.timestamp) && !isExactTimestamp(prev.timestamp)) {
      prev.timestamp = incoming.timestamp;
      prev.timestampExact = true;
      if (incoming.createdTimeMs > 0) prev.createdTimeMs = incoming.createdTimeMs;
    } else {
      if (!prev.timestamp && incoming.timestamp) prev.timestamp = incoming.timestamp;
      if (!prev.timestampExact && incoming.timestampExact) prev.timestampExact = true;
      if ((!prev.createdTimeMs || prev.createdTimeMs <= 0) && incoming.createdTimeMs > 0) {
        prev.createdTimeMs = incoming.createdTimeMs;
      }
    }
    if ((!prev.commentUrl || !prev.commentUrl.includes('comment_id=')) && incoming.commentUrl && incoming.commentUrl.includes('comment_id=')) {
      prev.commentUrl = incoming.commentUrl;
    }
    if (prev.source === 'dom' && incoming.source === 'graphql') {
      prev.source = 'dom+graphql';
    } else if (prev.source === 'graphql' && incoming.source === 'dom') {
      prev.source = 'dom+graphql';
    }
  }

  let captureSeq = 0;

  function upsertComment(collectedMap, sigToKey, rawItem, defaultPostUrl, defaultPostPageName) {
    const ts = rawItem.timestamp || '';
    const isRep = !!rawItem.isReply;
    const imgs = mergeCommentImages([], rawItem.images);
    const item = {
      commentId: extractNormalizedCommentId(rawItem.commentUrl, rawItem.commentId),
      parentCommentId: isRep ? extractParentCommentId(rawItem.commentUrl, rawItem.parentCommentId) : '',
      postUrl: rawItem.postUrl || defaultPostUrl,
      postPageName: rawItem.postPageName || defaultPostPageName,
      authorName: rawItem.authorName || 'Người dùng Facebook',
      authorUrl: rawItem.authorUrl || '',
      commentText: rawItem.commentText || '',
      images: imgs,
      isReply: isRep,
      replyTo: rawItem.replyTo || '',
      reactions: Number(rawItem.reactions) || 0,
      timestamp: ts,
      timestampExact: isExactTimestamp(ts) || Boolean(rawItem.timestampExact),
      createdTimeMs: estimateTimestampMs(ts, rawItem.createdTimeMs, startTime),
      commentUrl: rawItem.commentUrl || rawItem.postUrl || defaultPostUrl,
      source: rawItem.source || 'dom',
      seq: 0
    };

    if (!opts.includeReplies && item.isReply) return false;
    if (!item.commentText && !item.authorName && imgs.length === 0) return false;

    const normId = item.commentId;
    const sig = buildCommentSig(item);
    const idKey = normId ? `id:${normId}` : '';

    if (idKey && collectedMap.has(idKey)) {
      mergeItems(collectedMap.get(idKey), item);
      if (item.commentText) sigToKey.set(sig, idKey);
      return false;
    }

    if (item.commentText && sigToKey.has(sig)) {
      const existingKey = sigToKey.get(sig);
      const prev = collectedMap.get(existingKey);
      if (prev) {
        if (!idKey || !existingKey.startsWith('id:')) {
          mergeItems(prev, item);
          if (idKey && !existingKey.startsWith('id:')) {
            prev.commentId = normId;
            collectedMap.delete(existingKey);
            collectedMap.set(idKey, prev);
            sigToKey.set(sig, idKey);
          }
          return false;
        }
        // Check truncated prefix match when normIds exist vs text expansion
        const pTxt = (prev.commentText || '').replace(/\s+/g, ' ').trim();
        const iTxt = (item.commentText || '').replace(/\s+/g, ' ').trim();
        if (pTxt === iTxt && !prev.commentId) {
          mergeItems(prev, item);
          return false;
        }
      }
    }

    // Also check truncated prefix match across GraphQL/DOM when one lacks normId or uses different ID
    if (item.source === 'graphql' && item.commentText && idKey) {
      const auth = String(item.authorName || '').toLowerCase().trim();
      const fullNorm = item.commentText.replace(/\s+/g, ' ').trim();
      for (const [k, existing] of collectedMap.entries()) {
        if (String(existing.authorName || '').toLowerCase().trim() !== auth) continue;
        if (!!existing.isReply !== !!item.isReply) continue;
        const exNorm = (existing.commentText || '').replace(/\s+/g, ' ').trim();
        const exClean = exNorm.replace(/(?:\s*(?:\.\.\.|…|See more|Xem thêm)\s*)+$/i, '').trim();
        if (!k.startsWith('id:') && exClean && fullNorm.startsWith(exClean)) {
          mergeItems(existing, item);
          existing.commentId = normId;
          collectedMap.delete(k);
          collectedMap.set(idKey, existing);
          sigToKey.set(sig, idKey);
          return false;
        }
        if (k === idKey) {
          mergeItems(existing, item);
          return false;
        }
      }
    }

    const finalKey = idKey || `sig:${sig}:${collectedMap.size}`;
    item.seq = ++captureSeq;
    collectedMap.set(finalKey, item);
    if (item.commentText) sigToKey.set(sig, finalKey);
    return true;
  }

  function compareOldest(a, b) {
    const ta = Number(a.createdTimeMs) || 0;
    const tb = Number(b.createdTimeMs) || 0;
    if (ta > 0 && tb > 0 && ta !== tb) return ta - tb;
    if (ta > 0 && tb === 0) return -1;
    if (ta === 0 && tb > 0) return 1;

    const idCmp = compareNumericIdAsc(a.commentId, b.commentId);
    if (idCmp !== 0) return idCmp;

    return (a.seq || 0) - (b.seq || 0);
  }

  function sortAndGroupThreaded(items) {
    const roots = [];
    const replies = [];
    const rootById = new Map();
    const replyById = new Map();
    const rootsByAuthor = new Map();
    const childrenMap = new Map();

    for (const c of items) {
      if (!c.isReply) {
        c.replyCount = 0;
        roots.push(c);
        childrenMap.set(c, []);
        if (c.commentId) rootById.set(c.commentId, c);
        const ak = String(c.authorName || '').toLowerCase().trim();
        if (ak) {
          if (!rootsByAuthor.has(ak)) rootsByAuthor.set(ak, []);
          rootsByAuthor.get(ak).push(c);
        }
      } else {
        replies.push(c);
        if (c.commentId) replyById.set(c.commentId, c);
      }
    }

    const orphans = [];
    for (const r of replies) {
      let targetRoot = null;
      if (r.parentCommentId) {
        if (rootById.has(r.parentCommentId)) {
          targetRoot = rootById.get(r.parentCommentId);
        } else {
          let curParentId = r.parentCommentId;
          let hops = 0;
          while (curParentId && hops < 5) {
            hops++;
            const pRep = replyById.get(curParentId);
            if (!pRep || !pRep.parentCommentId) break;
            if (rootById.has(pRep.parentCommentId)) {
              targetRoot = rootById.get(pRep.parentCommentId);
              break;
            }
            curParentId = pRep.parentCommentId;
          }
        }
      }

      if (!targetRoot && r.replyTo) {
        const ak = String(r.replyTo || '').toLowerCase().trim();
        const cands = rootsByAuthor.get(ak);
        if (cands && cands.length > 0) {
          const rTs = Number(r.createdTimeMs) || 0;
          if (rTs > 0) {
            const valid = cands.filter((rt) => !rt.createdTimeMs || rt.createdTimeMs <= rTs);
            if (valid.length > 0) {
              valid.sort(compareOldest);
              targetRoot = valid[valid.length - 1];
            }
          }
          if (!targetRoot) targetRoot = cands[0];
        }
      }

      if (targetRoot) {
        if (!r.parentCommentId && targetRoot.commentId) {
          r.parentCommentId = targetRoot.commentId;
        }
        if (!r.replyTo && targetRoot.authorName) {
          r.replyTo = targetRoot.authorName;
        }
        childrenMap.get(targetRoot).push(r);
      } else {
        orphans.push(r);
      }
    }

    const topItems = [...roots, ...orphans].sort(compareOldest);
    const result = [];
    for (const item of topItems) {
      if (!item.isReply) {
        const kids = (childrenMap.get(item) || []).sort(compareOldest);
        item.replyCount = kids.length;
        result.push(item);
        for (const kid of kids) result.push(kid);
      } else {
        result.push(item);
      }
    }
    return result;
  }

  function extractPostTokensForSsr(urlStr) {
    const tokens = [];
    if (!urlStr) return tokens;
    const s = String(urlStr);
    const pfbidMatches = s.match(/pfbid[A-Za-z0-9]+/g);
    if (pfbidMatches) {
      for (const m of pfbidMatches) tokens.push(m);
    }
    const rxList = [
      /\/posts\/(\d+)/i,
      /\/reel\/(\d+)/i,
      /\/videos\/(\d+)/i,
      /[?&]multi_permalinks=(\d+)/i,
      /[?&]fbid=(\d+)/i,
      /[?&]story_fbid=(\d+)/i,
      /[?&]v=(\d+)/i
    ];
    for (const rx of rxList) {
      const m = s.match(rx);
      if (m && m[1]) tokens.push(m[1]);
    }
    return tokens;
  }

  function extractStrictSsrCommentPostTokens(urlStr) {
    const tokens = [];
    if (!urlStr) return tokens;
    const s = String(urlStr);
    const pfbidMatches = s.match(/pfbid[A-Za-z0-9]+/g);
    if (pfbidMatches) {
      for (const m of pfbidMatches) tokens.push(m);
    }
    const rxList = [
      /\/posts\/(\d+)/i,
      /\/reel\/(\d+)/i,
      /\/videos\/(\d+)/i,
      /[?&]multi_permalinks=(\d+)/i,
      /[?&]story_fbid=(\d+)/i
    ];
    for (const rx of rxList) {
      const m = s.match(rx);
      if (m && m[1]) tokens.push(m[1]);
    }
    return tokens;
  }

  function extractSsrReactionCount(feedback) {
    if (!feedback || typeof feedback !== 'object') return 0;
    if (feedback.reactors && typeof feedback.reactors.count === 'number') {
      return Math.max(0, Math.round(feedback.reactors.count));
    }
    if (feedback.reaction_count && typeof feedback.reaction_count.count === 'number') {
      return Math.max(0, Math.round(feedback.reaction_count.count));
    }
    const tr = feedback.top_reactions;
    if (tr) {
      if (Array.isArray(tr.summary)) {
        return tr.summary.reduce((acc, s) => acc + (Number(s && s.reaction_count) || 0), 0);
      }
      if (tr.summary && typeof tr.summary.total_count === 'number') {
        return Math.max(0, Math.round(tr.summary.total_count));
      }
      if (Array.isArray(tr.edges)) {
        return tr.edges.reduce((acc, e) => acc + (Number(e && (e.reaction_count || (e.node && e.node.reaction_count))) || 0), 0);
      }
    }
    return 0;
  }

  function harvestInitialRelayComments(collectedMap, sigToKey, postPageName) {
    const pageTokens = extractPostTokensForSsr(location.href || '');
    if (pageTokens.length === 0) {
      const ogUrl = document.querySelector('meta[property="og:url"]')?.getAttribute('content') || '';
      if (ogUrl) pageTokens.push(...extractPostTokensForSsr(ogUrl));
    }

    const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
    let captured = 0;

    for (const sc of scripts) {
      const raw = sc.textContent || '';
      if (!raw || raw.length > 1500000) continue;
      if (!/(?:"__typename"\s*:\s*"Comment"|"created_time"|"top_level_comments")/i.test(raw)) continue;

      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        continue;
      }
      if (!parsed || typeof parsed !== 'object') continue;

      const seen = new WeakSet();
      const stack = [{ node: parsed, depth: 0, inReply: false, replyParentAuthor: '', parentCommentId: '' }];

      while (stack.length > 0) {
        const cur = stack.pop();
        const obj = cur.node;
        if (!obj || typeof obj !== 'object' || cur.depth > 45) continue;
        if (seen.has(obj)) continue;
        seen.add(obj);

        if (Array.isArray(obj)) {
          for (let i = obj.length - 1; i >= 0; i--) {
            if (obj[i] && typeof obj[i] === 'object') {
              stack.push({
                node: obj[i],
                depth: cur.depth + 1,
                inReply: cur.inReply,
                replyParentAuthor: cur.replyParentAuthor,
                parentCommentId: cur.parentCommentId
              });
            }
          }
          continue;
        }

        const isCommentNode =
          obj.__typename === 'Comment' ||
          (obj.body &&
            typeof obj.body.text === 'string' &&
            obj.author &&
            typeof obj.author.name === 'string' &&
            (obj.created_time || obj.legacy_fbid || obj.id || obj.url));

        let nextReplyParent = cur.replyParentAuthor;
        let nextInReply = cur.inReply;
        let nextParentCommentId = cur.parentCommentId;

        if (isCommentNode) {
          const commentUrl = String(obj.url || obj.permalink_url || (obj.feedback && obj.feedback.url) || '');
          const cmtTokens = extractStrictSsrCommentPostTokens(commentUrl);
          const hasConflictingToken =
            pageTokens.length > 0 &&
            cmtTokens.length > 0 &&
            !cmtTokens.some((t) => pageTokens.includes(t));

          if (!hasConflictingToken) {
            const commentId = String(obj.legacy_fbid || obj.id || '');
            const normId = extractNormalizedCommentId(commentUrl, commentId);
            const authorName = (obj.author && obj.author.name) ? String(obj.author.name).trim() : '';
            const rawAuthorUrl =
              (obj.author && (obj.author.url || obj.author.uri)) ||
              (obj.author && obj.author.id ? `https://www.facebook.com/${obj.author.id}` : '');
            const authorUrl = rawAuthorUrl ? cleanProfileUrl(rawAuthorUrl) : '';
            const commentText = obj.body && typeof obj.body.text === 'string' ? obj.body.text : '';
            const isReply = Boolean(
              cur.inReply ||
              (typeof obj.depth === 'number' && obj.depth > 0) ||
              obj.parent_feedback ||
              obj.reply_parent_comment_id ||
              commentUrl.includes('reply_comment_id=')
            );
            const parentCommentId = isReply
              ? String(
                  obj.reply_parent_comment_id ||
                  (obj.reply_parent_comment && (obj.reply_parent_comment.legacy_fbid || obj.reply_parent_comment.id)) ||
                  cur.parentCommentId ||
                  extractParentCommentId(commentUrl, '') ||
                  ''
                )
              : '';
            const replyTo = String(
              (obj.reply_parent_comment && obj.reply_parent_comment.author && obj.reply_parent_comment.author.name) ||
              (isReply ? cur.replyParentAuthor : '') ||
              ''
            ).trim();
            const reactions = extractSsrReactionCount(obj.feedback);
            const rawCreated = Number(obj.created_time);
            const createdTimeMs = Number.isFinite(rawCreated) && rawCreated > 0
              ? (rawCreated > 1e12 ? rawCreated : rawCreated * 1000)
              : 0;
            const timestamp = createdTimeMs > 0 ? formatYMDHM(createdTimeMs) : '';
            const ssrImages = extractSsrCommentAttachments(obj);

            const matchedByUrl = pageTokens.length > 0 && cmtTokens.some((t) => pageTokens.includes(t));
            const matchedByExistingId = !!(normId && collectedMap.has(`id:${normId}`));
            const sig = buildCommentSig({ authorName, commentText, isReply });
            let matchedByExistingSig = !!(commentText && sigToKey.has(sig));
            if (!matchedByExistingSig && commentText && authorName) {
              const authLow = authorName.toLowerCase().trim();
              const fullNorm = commentText.replace(/\s+/g, ' ').trim();
              for (const existing of collectedMap.values()) {
                if (String(existing.authorName || '').toLowerCase().trim() !== authLow) continue;
                if (!!existing.isReply !== isReply) continue;
                const exClean = (existing.commentText || '').replace(/\s+/g, ' ').trim().replace(/(?:\s*(?:\.\.\.|…|See more|Xem thêm)\s*)+$/i, '').trim();
                if (exClean && fullNorm.startsWith(exClean)) {
                  matchedByExistingSig = true;
                  break;
                }
              }
            }

            if ((commentText || authorName || ssrImages.length > 0) && (matchedByUrl || matchedByExistingId || matchedByExistingSig)) {
              upsertComment(collectedMap, sigToKey, {
                commentId,
                parentCommentId,
                authorName: authorName || 'Người dùng Facebook',
                authorUrl,
                commentText,
                images: ssrImages,
                isReply,
                replyTo,
                reactions,
                timestamp,
                timestampExact: createdTimeMs > 0,
                createdTimeMs,
                commentUrl,
                source: 'graphql'
              }, location.href, postPageName);
              captured++;
            }
            if (authorName) nextReplyParent = authorName;
            if (!isReply && commentId) nextParentCommentId = commentId;
          }
          nextInReply = true;
        }

        const keys = Object.keys(obj);
        for (let ki = keys.length - 1; ki >= 0; ki--) {
          const k = keys[ki];
          const v = obj[k];
          if (!v || typeof v !== 'object') continue;
          const replyKey = /^(?:replies_connection|replies|comment_replies|replies_feedback)$/i.test(k);
          stack.push({
            node: v,
            depth: cur.depth + 1,
            inReply: nextInReply || replyKey,
            replyParentAuthor: nextReplyParent,
            parentCommentId: nextParentCommentId
          });
        }
      }
    }
    return captured;
  }

  function harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName) {
    const articles = getCommentArticles(scope, mainPostArticle);
    for (const art of articles) {
      const item = extractCommentItem(art, location.href, postPageName);
      upsertComment(collectedMap, sigToKey, item, location.href, postPageName);
    }
    return articles.length;
  }

  const MORE_COMMENTS_RE = /(?:(?:view|see|load|show)\s+(?:(?:all|more|previous|hidden|[\d.,]+\s*(?:k|m)?)\s+)*comments?(?:\s*\([\d.,kKmM+]+\))?|\b[\d.,]+\s*(?:k|m)?\s*more\s+comments?(?![\p{L}])|(?:xem|hiển thị|tải)\s+(?:(?:thêm|tất cả|các|nhiều|[\d.,]+\s*(?:k|n|tr|nghìn|triệu)?)\s+)*bình luận(?:\s+(?:trước|khác|bị ẩn|nữa|mới hơn))?(?:\s*\([\d.,kKmMnN+]+\))?|\b[\d.,]+\s*(?:k|n|tr|nghìn|triệu)?\s*bình luận\s+(?:khác|trước|bị ẩn|nữa)(?![\p{L}]))/iu;
  const REPLY_BTN_RE = /(?:(?<![\p{L}])(?:replied|đã trả lời)\s*(?:[·•\-]\s*)?(?:(?:xem|view|see)\s+)?(?:\d[\d.,]*\s*(?:k|m|n|tr)?\s*)?(?:repl(?:y|ies)|phản hồi|câu trả lời)|(?<![\p{L}])(?:view|see|load|show)\s+(?:(?:all|more|previous|other|[\d.,]+\s*(?:k|m)?)\s+)*repl(?:y|ies)(?:\s*\([\d.,kKmM+]+\))?|\b[\d.,]+\s*(?:k|m)?\s*more\s+repl(?:y|ies)(?![\p{L}])|(?<![\p{L}])(?:xem|hiển thị|tải)\s+(?:(?:thêm|tất cả|các|nhiều|[\d.,]+\s*(?:k|n|tr|nghìn|triệu)?)\s+)*(?:phản hồi|câu trả lời)(?:\s+(?:trước|khác|nữa|mới hơn))?(?:\s*\([\d.,kKmMnN+]+\))?|\b[\d.,]+\s*(?:k|n|tr|nghìn|triệu)?\s*(?:phản hồi|câu trả lời)(?:\s+(?:khác|trước|nữa))?(?![\p{L}]))/iu;

  function isExcludedControlLabel(btn, lbl, collectedCount) {
    if (!lbl || lbl.length > 140) return true;
    const hasPopup = btn.getAttribute('aria-haspopup');
    if (hasPopup === 'menu' || hasPopup === 'listbox') return true;
    if (/^(?:all comments|tất cả bình luận|most relevant|phù hợp nhất|newest|mới nhất|top comments|hàng đầu|comments?|bình luận)$/i.test(lbl)) {
      return true;
    }
    if (collectedCount > 0 && /^[\d.,]+\s*(?:k|m|b|n|tr|nghìn|triệu)?\s*(?:comments?|bình luận)$/i.test(lbl)) {
      return true;
    }
    return false;
  }

  function isExcludedReplyButton(btn, lbl) {
    if (!lbl || lbl.length > 160) return true;
    const hasPopup = btn.getAttribute('aria-haspopup');
    if (hasPopup === 'menu' || hasPopup === 'listbox') return true;
    if (/^(?:reply|phản hồi|trả lời|like|thích|share|chia sẻ|hide|ẩn)$/i.test(lbl)) return true;
    return false;
  }

  function getCommentScrollContainers(scope, mainPostArticle, searchRoot) {
    const scrollContainers = new Set();
    const cmts = getCommentArticles(scope, mainPostArticle);
    let cur = cmts.length > 0 ? cmts[cmts.length - 1] : scope;

    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.scrollHeight > cur.clientHeight + 16 && cur.clientHeight > 80) {
        try {
          const ov = getComputedStyle(cur).overflowY;
          if (ov === 'auto' || ov === 'scroll' || ov === 'overlay') {
            scrollContainers.add(cur);
          }
        } catch (e) {}
      }
      cur = cur.parentElement;
    }

    const root = searchRoot || scope;
    const innerScrolls = Array.from(root.querySelectorAll('div'));
    for (const el of innerScrolls) {
      if (!isInsideAllowedRoot(el, root, mainPostArticle)) continue;
      if (el.scrollHeight > el.clientHeight + 16 && el.clientHeight > 80) {
        try {
          const ov = getComputedStyle(el).overflowY;
          if (ov === 'auto' || ov === 'scroll' || ov === 'overlay') {
            scrollContainers.add(el);
          }
        } catch (e) {}
      }
    }
    return Array.from(scrollContainers);
  }

  async function smartScrollComments(scope, mainPostArticle, searchRoot, isNudge) {
    const scrollContainers = getCommentScrollContainers(scope, mainPostArticle, searchRoot);
    const cmts = getCommentArticles(scope, mainPostArticle);
    const root = searchRoot || scope;

    if (scrollContainers.length > 0) {
      for (const sc of scrollContainers) {
        try {
          if (isNudge) {
            sc.scrollTop = Math.max(0, sc.scrollTop - 260);
            await sleep(220);
          }
          sc.scrollTop = sc.scrollHeight;
          sc.dispatchEvent(new Event('scroll', { bubbles: true }));
          if (typeof WheelEvent === 'function') {
            sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 600, bubbles: true, cancelable: true }));
          }
        } catch (e) {}
      }
      return true;
    }

    // No dedicated scrollable container -> scroll bottom-most element inside searchRoot into view (NEVER scroll past scope into Recent posts!)
    let targetEl = null;
    const btns = Array.from(root.querySelectorAll('[role="button"], button, span[role="button"]'));
    for (let i = btns.length - 1; i >= 0; i--) {
      const b = btns[i];
      if (!isInsideAllowedRoot(b, root, mainPostArticle)) continue;
      const lbl = getButtonLabel(b);
      if (!isExcludedControlLabel(b, lbl, cmts.length) && MORE_COMMENTS_RE.test(lbl)) {
        targetEl = b;
        break;
      }
    }
    if (!targetEl) {
      const spinner = root.querySelector('[role="progressbar"], [aria-busy="true"]');
      if (spinner && isInsideAllowedRoot(spinner, root, mainPostArticle)) targetEl = spinner;
    }
    if (!targetEl && cmts.length > 0) {
      targetEl = cmts[cmts.length - 1];
    }

    if (targetEl) {
      try {
        if (isNudge) {
          window.scrollBy(0, -240);
          await sleep(220);
          targetEl.scrollIntoView({ block: 'end', behavior: 'instant' });
        } else {
          targetEl.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
      } catch (e) {}
    }
    return false;
  }

  function expandTruncatedTexts(scope, mainPostArticle, searchRoot) {
    const root = searchRoot || scope;
    const buttons = Array.from(root.querySelectorAll('[role="button"], button, span[role="button"]'));
    let expanded = 0;
    for (const btn of buttons) {
      if (!isInsideAllowedRoot(btn, root, mainPostArticle)) continue;
      const parentArt = btn.closest('[role="article"]');
      if (!parentArt || !isCommentArticle(parentArt, mainPostArticle)) continue;
      const txt = (btn.textContent || '').trim();
      if (/^(?:see more|xem thêm)$/i.test(txt)) {
        try {
          btn.click();
          expanded++;
        } catch (e) {}
      }
    }
    return expanded;
  }

  let lastProgressAt = 0;
  function emitProgress(info, force) {
    const now = Date.now();
    if (!force && now - lastProgressAt < 1500) return;
    lastProgressAt = now;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({
          action: 'COMMENT_PROGRESS',
          phase: info.phase,
          collectedCount: info.collectedCount,
          expectedTotal: info.expectedTotal,
          domCount: info.domCount,
          graphqlCount: info.graphqlCount,
          switchedFilter: info.switchedFilter,
          rounds: info.rounds,
          clickedMore: info.clickedMore,
          clickedReplies: info.clickedReplies
        });
      }
    } catch (e) {}
  }

  let onTapMessage = null;

  try {
    const blocker = checkBlockers();
    if (blocker) {
      return { ok: false, errorCode: blocker.errorCode, errorMessage: blocker.errorMessage };
    }

    dismissLoginDialogIfAny();
    await sleep(300);

    let { scope, mainPostArticle, scopeTag } = findScopeInfo();
    let searchRoot = getControlSearchRoot(scope, mainPostArticle);
    await tryOpenCommentsIfZero(scope, mainPostArticle, searchRoot);
    ({ scope, mainPostArticle, scopeTag } = findScopeInfo());
    searchRoot = getControlSearchRoot(scope, mainPostArticle);

    const metaTitle = (document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '').trim();
    let postPageName = metaTitle ? metaTitle.split('|').pop().split(' - ')[0].trim() : 'Facebook Post';
    const headEl = scope ? scope.querySelector('h2 a, h3 a, h2 [role="button"], strong a') : null;
    if (headEl && headEl.textContent && headEl.textContent.trim()) {
      postPageName = headEl.textContent.trim();
    }

    const collectedMap = new Map();
    const sigToKey = new Map();
    let graphqlCapturedCount = 0;
    let lastGraphqlAt = 0;
    let lastNewCommentAt = Date.now();

    function ingestGraphQLItems(items) {
      if (!Array.isArray(items) || items.length === 0) return;
      graphqlCapturedCount += items.length;
      lastGraphqlAt = Date.now();
      for (const it of items) {
        if (upsertComment(collectedMap, sigToKey, it, location.href, postPageName)) {
          lastNewCommentAt = Date.now();
        }
      }
    }

    onTapMessage = function (event) {
      const msg = event && event.data;
      if (msg && msg.__FB_CMT_TAP__ && Array.isArray(msg.items)) {
        ingestGraphQLItems(msg.items);
      }
    };
    window.addEventListener('message', onTapMessage);

    // Drain same-world buffer (tests/fallback) and request MAIN-world flush
    if (Array.isArray(window.__FB_CMT_TAP_BUFFER__) && window.__FB_CMT_TAP_BUFFER__.length > 0) {
      ingestGraphQLItems(window.__FB_CMT_TAP_BUFFER__);
    }
    try { window.postMessage({ __FB_CMT_TAP_FLUSH__: true }, '*'); } catch (e) {}
    await sleep(50);

    let expectedTotal = detectExpectedTotalComments(searchRoot, mainPostArticle);
    const filterInit = await ensureAllCommentsFilter(scope, mainPostArticle, searchRoot);
    let switchedFilter = filterInit.switched;

    // Harvest initial visible comments + initial SSR JSON immediately
    const preInitTotal = collectedMap.size;
    harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
    harvestInitialRelayComments(collectedMap, sigToKey, postPageName);
    if (collectedMap.size > preInitTotal) lastNewCommentAt = Date.now();
    if (!expectedTotal) expectedTotal = detectExpectedTotalComments(searchRoot, mainPostArticle);

    let rounds = 0;
    let cycles = 0;
    let clickedMore = 0;
    let clickedReplies = 0;
    let lastScopeEl = scope;
    let stopReason = 'NO_MORE_CONTROLS_AND_IDLE';
    const moreBtnState = new WeakMap();
    const replyBtnState = new WeakMap();

    function countSources() {
      let domCount = 0;
      let gqlCount = 0;
      for (const it of collectedMap.values()) {
        if (it.source === 'dom') domCount++;
        else if (it.source === 'graphql') gqlCount++;
        else { domCount++; gqlCount++; }
      }
      return { domCount, gqlCount };
    }

    async function waitForNetworkAndDom(root, prevTotal, didClick) {
      const waitStart = Date.now();
      await sleep(didClick ? 850 : 450);
      harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
      if (collectedMap.size > prevTotal) lastNewCommentAt = Date.now();

      while (Date.now() - waitStart < 4000) {
        const elapsed = Date.now() - waitStart;
        const spinning = hasActiveSpinner(root);
        const recentGql = Date.now() - lastGraphqlAt < 1100;
        const waitAfterClick = didClick && elapsed < 1800 && collectedMap.size === prevTotal;
        if (!spinning && !recentGql && !waitAfterClick) {
          break;
        }
        await sleep(350);
        harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
        if (collectedMap.size > prevTotal) lastNewCommentAt = Date.now();
        if (!spinning && collectedMap.size > prevTotal && !recentGql) {
          break;
        }
      }
    }

    while (cycles < 3 && Date.now() - startTime < opts.maxDurationMs && rounds < 600) {
      if (collectedMap.size >= opts.maxComments) {
        stopReason = 'MAX_REACHED';
        break;
      }
      cycles++;
      const cycleStartTotal = collectedMap.size;

      // ==================== PHASE 1: LOAD ALL ROOT COMMENTS ====================
      let idleRounds = 0;
      while (Date.now() - startTime < opts.maxDurationMs && rounds < 600) {
        if (collectedMap.size >= opts.maxComments) {
          stopReason = 'MAX_REACHED';
          break;
        }

        const freshScopeInfo = findScopeInfo();
        if (freshScopeInfo.scope !== lastScopeEl) {
          scope = freshScopeInfo.scope;
          mainPostArticle = freshScopeInfo.mainPostArticle;
          scopeTag = freshScopeInfo.scopeTag;
          searchRoot = getControlSearchRoot(scope, mainPostArticle);
          lastScopeEl = scope;
          harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
          if (!switchedFilter) {
            const fRes = await ensureAllCommentsFilter(scope, mainPostArticle, searchRoot);
            switchedFilter = fRes.switched;
            harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
          }
        } else {
          searchRoot = getControlSearchRoot(scope, mainPostArticle);
          harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
        }

        if (!expectedTotal) {
          expectedTotal = detectExpectedTotalComments(searchRoot, mainPostArticle);
        }

        if (!switchedFilter && (rounds === 1 || rounds === 3 || idleRounds === 2)) {
          const fRes = await ensureAllCommentsFilter(scope, mainPostArticle, searchRoot);
          if (fRes.switched) {
            switchedFilter = true;
            harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
            idleRounds = 0;
          }
        }

        const prevTotal = collectedMap.size;
        let didClick = false;
        const buttons = Array.from(searchRoot.querySelectorAll('[role="button"], button, span[role="button"]'));

        let moreInRound = 0;
        for (const btn of buttons) {
          if (moreInRound >= 6) break;
          if (!isInsideAllowedRoot(btn, searchRoot, mainPostArticle)) continue;
          if (!isElementVisible(btn)) continue;
          const lbl = getButtonLabel(btn);
          if (isExcludedControlLabel(btn, lbl, collectedMap.size)) continue;
          if (!MORE_COMMENTS_RE.test(lbl)) continue;

          const st = moreBtnState.get(btn) || { lastText: '', sameTextClicks: 0, totalClicks: 0 };
          if (st.lastText === lbl) {
            if (st.sameTextClicks >= 2) continue;
            st.sameTextClicks++;
          } else {
            st.lastText = lbl;
            st.sameTextClicks = 1;
          }
          if (st.totalClicks >= 60) continue;
          st.totalClicks++;
          moreBtnState.set(btn, st);

          triggerRealisticClick(btn);
          clickedMore++;
          moreInRound++;
          didClick = true;
        }

        expandTruncatedTexts(scope, mainPostArticle, searchRoot);
        await smartScrollComments(scope, mainPostArticle, searchRoot, idleRounds >= 2);
        await waitForNetworkAndDom(searchRoot, prevTotal, didClick);

        rounds++;
        const src = countSources();
        emitProgress({
          phase: `Chu kỳ ${cycles} • Pha 1: Tải bình luận gốc`,
          collectedCount: collectedMap.size,
          expectedTotal,
          domCount: src.domCount,
          graphqlCount: Math.max(src.gqlCount, graphqlCapturedCount),
          switchedFilter,
          rounds,
          clickedMore,
          clickedReplies
        }, false);

        if (collectedMap.size > prevTotal) {
          lastNewCommentAt = Date.now();
          idleRounds = 0;
        } else {
          idleRounds++;
        }

        if (Date.now() - lastNewCommentAt > 25000) {
          stopReason = 'NO_NEW_COMMENTS_STALLED';
          break;
        }

        const idleLimit = cycles === 1 ? 3 : 2;
        if (
          idleRounds >= idleLimit + 1 ||
          (idleRounds >= idleLimit && !didClick && !hasActiveSpinner(searchRoot) && Date.now() - lastGraphqlAt >= 1200)
        ) {
          stopReason = 'NO_MORE_CONTROLS_AND_IDLE';
          break;
        }
      }

      // ==================== PHASE 2: EXPAND ALL REPLIES (REUSED-BUTTON & TOP-TO-BOTTOM SWEEP SAFE) ====================
      if (opts.includeReplies && collectedMap.size < opts.maxComments && Date.now() - startTime < opts.maxDurationMs) {
        lastNewCommentAt = Date.now();
        if (stopReason === 'NO_NEW_COMMENTS_STALLED') {
          stopReason = 'NO_MORE_CONTROLS_AND_IDLE';
        }
        let repRounds = 0;
        let repIdle = 0;
        let didTopSweep = false;

        function clickVisibleRepliesInRoot(rootEl, maxClicks) {
          const btns = Array.from(rootEl.querySelectorAll('[role="button"], button, span[role="button"]'));
          let clicks = 0;
          for (const btn of btns) {
            if (clicks >= maxClicks) break;
            if (!isInsideAllowedRoot(btn, rootEl, mainPostArticle)) continue;
            if (!isElementVisible(btn)) continue;
            const lbl = getButtonLabel(btn);
            if (isExcludedReplyButton(btn, lbl)) continue;
            if (!REPLY_BTN_RE.test(lbl)) continue;

            const st = replyBtnState.get(btn) || { lastText: '', sameTextClicks: 0, totalClicks: 0 };
            if (st.lastText === lbl) {
              if (st.sameTextClicks >= 2) continue;
              st.sameTextClicks++;
            } else {
              st.lastText = lbl;
              st.sameTextClicks = 1;
            }
            if (st.totalClicks >= 35) continue;
            st.totalClicks++;
            replyBtnState.set(btn, st);

            triggerRealisticClick(btn);
            clickedReplies++;
            clicks++;
          }
          return clicks;
        }

        while (Date.now() - startTime < opts.maxDurationMs && repRounds < 160) {
          if (collectedMap.size >= opts.maxComments) {
            stopReason = 'MAX_REACHED';
            break;
          }
          searchRoot = getControlSearchRoot(scope, mainPostArticle);
          const prevTotal = collectedMap.size;
          const repInRound = clickVisibleRepliesInRoot(searchRoot, 10);

          expandTruncatedTexts(scope, mainPostArticle, searchRoot);

          if (repInRound === 0) {
            harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
            if (didTopSweep) break;
            didTopSweep = true;

            let sweepClicks = 0;
            const scList = getCommentScrollContainers(scope, mainPostArticle, searchRoot);
            if (scList.length > 0) {
              for (const sc of scList) {
                const maxH = sc.scrollHeight || 0;
                const stepPx = Math.max(240, Math.round((sc.clientHeight || 300) * 0.7));
                let pos = 0;
                let steps = 0;
                while (pos <= maxH && steps < 45 && Date.now() - startTime < opts.maxDurationMs && collectedMap.size < opts.maxComments) {
                  try {
                    sc.scrollTop = pos;
                    sc.dispatchEvent(new Event('scroll', { bubbles: true }));
                  } catch (e) {}
                  await sleep(260);
                  const beforeStep = collectedMap.size;
                  harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
                  const c = clickVisibleRepliesInRoot(searchRoot, 8);
                  expandTruncatedTexts(scope, mainPostArticle, searchRoot);
                  if (c > 0) {
                    sweepClicks += c;
                    await waitForNetworkAndDom(searchRoot, beforeStep, true);
                  }
                  if (collectedMap.size > beforeStep) {
                    lastNewCommentAt = Date.now();
                  }
                  rounds++;
                  steps++;
                  pos += stepPx;
                  const src = countSources();
                  emitProgress({
                    phase: `Chu kỳ ${cycles} • Pha 2: Quét & mở phản hồi từ trên xuống`,
                    collectedCount: collectedMap.size,
                    expectedTotal,
                    domCount: src.domCount,
                    graphqlCount: Math.max(src.gqlCount, graphqlCapturedCount),
                    switchedFilter,
                    rounds,
                    clickedMore,
                    clickedReplies
                  }, false);
                }
              }
            } else {
              const cmts = getCommentArticles(scope, mainPostArticle);
              if (cmts.length > 2) {
                const jump = Math.max(1, Math.ceil(cmts.length / 20));
                for (let ci = 0; ci < cmts.length && Date.now() - startTime < opts.maxDurationMs; ci += jump) {
                  try { cmts[ci].scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (e) {}
                  await sleep(180);
                  const beforeStep = collectedMap.size;
                  harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
                  const c = clickVisibleRepliesInRoot(searchRoot, 8);
                  if (c > 0) {
                    sweepClicks += c;
                    await waitForNetworkAndDom(searchRoot, beforeStep, true);
                  }
                  if (collectedMap.size > beforeStep) lastNewCommentAt = Date.now();
                }
              }
            }

            if (sweepClicks === 0) break;
            continue;
          }

          await waitForNetworkAndDom(searchRoot, prevTotal, true);

          repRounds++;
          rounds++;
          const src = countSources();
          emitProgress({
            phase: `Chu kỳ ${cycles} • Pha 2: Mở rộng phản hồi (Replies)`,
            collectedCount: collectedMap.size,
            expectedTotal,
            domCount: src.domCount,
            graphqlCount: Math.max(src.gqlCount, graphqlCapturedCount),
            switchedFilter,
            rounds,
            clickedMore,
            clickedReplies
          }, false);

          if (collectedMap.size > prevTotal) {
            lastNewCommentAt = Date.now();
            repIdle = 0;
          } else {
            repIdle++;
            if (Date.now() - lastNewCommentAt > 25000) {
              stopReason = 'NO_NEW_COMMENTS_STALLED';
              break;
            }
            if (repIdle >= 3) break;
          }
        }
      }

      if (Date.now() - startTime >= opts.maxDurationMs) {
        stopReason = 'TIMEOUT';
        break;
      }
      if (Date.now() - lastNewCommentAt > 25000) {
        stopReason = 'NO_NEW_COMMENTS_STALLED';
        break;
      }

      const cycleAdded = collectedMap.size - cycleStartTotal;
      if (cycleAdded === 0) {
        break;
      }
    }

    if (Date.now() - startTime >= opts.maxDurationMs && stopReason !== 'MAX_REACHED') {
      stopReason = 'TIMEOUT';
    } else if (collectedMap.size >= opts.maxComments) {
      stopReason = 'MAX_REACHED';
    }

    // Final expansion & harvest pass + SSR JSON enrichment
    expandTruncatedTexts(scope, mainPostArticle, searchRoot);
    await sleep(300);
    const rawVisibleArticles = harvestVisible(scope, mainPostArticle, collectedMap, sigToKey, postPageName);
    harvestInitialRelayComments(collectedMap, sigToKey, postPageName);

    const sortedThreaded = sortAndGroupThreaded(Array.from(collectedMap.values()));
    const comments = sortedThreaded
      .slice(0, opts.maxComments)
      .map((c) => {
        const copy = Object.assign({}, c);
        delete copy.source;
        delete copy.seq;
        return copy;
      });

    const finalSrc = countSources();
    emitProgress({
      phase: 'Hoàn tất trích xuất',
      collectedCount: comments.length,
      expectedTotal,
      domCount: finalSrc.domCount,
      graphqlCount: Math.max(finalSrc.gqlCount, graphqlCapturedCount),
      switchedFilter,
      rounds,
      clickedMore,
      clickedReplies
    }, true);

    const sampleAria = Array.from(document.querySelectorAll('[role="article"][aria-label]'))
      .slice(0, 3)
      .map((a) => a.getAttribute('aria-label'));

    return {
      ok: true,
      data: {
        postUrl: location.href,
        postPageName,
        totalCollected: comments.length,
        comments
      },
      debug: {
        scopeTag,
        switchedFilter,
        expectedTotal,
        domCount: finalSrc.domCount,
        graphqlCount: Math.max(finalSrc.gqlCount, graphqlCapturedCount),
        cycles,
        rounds,
        clickedMore,
        clickedReplies,
        stopReason,
        rawArticles: rawVisibleArticles,
        harvestedUnique: comments.length,
        sampleAria
      }
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'COMMENT_SCRAPE_ERR',
      errorMessage: err && err.message ? err.message : 'Lỗi trích xuất bình luận Facebook.'
    };
  } finally {
    if (onTapMessage) {
      try { window.removeEventListener('message', onTapMessage); } catch (e) {}
    }
  }
})();
