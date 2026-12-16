(async function () {
  const opts = window.__FB_PAGE_SCAN_OPTS__ || {};
  const MAX_POSTS = Math.max(5, Math.min(250, Number(opts.maxPosts) || 30));
  const MONTHS_BACK = Math.max(0, Math.min(12, Number(opts.monthsBack) || 0));
  const CUTOFF_MS = MONTHS_BACK > 0 ? (Date.now() - MONTHS_BACK * 30 * 86400000) : 0;
  const MAX_DURATION_MS = Math.max(45000, Math.min(480000, Number(opts.maxDurationMs) || 300000));
  const STARTED_AT = Date.now();

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  const CREATIVE_PRIORITY = {
    reels: 5,
    video: 4,
    multi_photo: 3,
    photo: 2,
    link: 1,
    status: 0
  };

  const REACTION_ID_MAP = {
    '1635855486666999': 'like',
    '1678524932434102': 'love',
    '613557422527858': 'care',
    '115940658764963': 'haha',
    '478547315650144': 'wow',
    '908563459236466': 'sad',
    '444813342392137': 'angry',
    '1': 'like',
    '2': 'love',
    '16': 'care',
    '4': 'haha',
    '3': 'wow',
    '7': 'sad',
    '8': 'angry'
  };

  function cleanUrl(raw) {
    if (!raw) return '';
    try {
      const u = new URL(String(raw), 'https://www.facebook.com');
      u.hostname = 'www.facebook.com';
      for (const k of Array.from(u.searchParams.keys())) {
        if (
          ['fbclid', '__tn__', 'mibextid', 'rdid', 'ref', 'comment_id', 'reply_comment_id'].includes(k) ||
          k.startsWith('__cft__') ||
          k.startsWith('utm_')
        ) {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    } catch (e) {
      return String(raw);
    }
  }

  function cleanCaptionText(raw) {
    return String(raw || '')
      .replace(/(?:\.\.\.|…)?\s*(?:xem thêm|see more|ẩn bớt|see less)\s*$/i, '')
      .trim();
  }

  function isTruncatedCaption(raw) {
    return /(?:\.\.\.|…)\s*(?:xem thêm|see more)?\s*$/i.test(String(raw || '').trim());
  }

  function parseCompactNumber(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
    if (!raw) return 0;
    const s = String(raw).replace(/\u00A0/g, ' ').trim().toLowerCase();
    const m = s.match(/([0-9]+(?:[.,][0-9]+)*)\s*(nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?(?![\p{L}])/iu);
    if (!m) return 0;
    let numStr = m[1];
    const unit = (m[2] || '').toLowerCase();
    let mult = 1;
    if (unit === 'k' || unit === 'n' || unit === 'nghìn' || unit === 'nghin') mult = 1000;
    else if (unit === 'tr' || unit === 'triệu' || unit === 'trieu' || unit === 'm') mult = 1000000;
    else if (unit === 'tỷ' || unit === 'ty' || unit === 'b') mult = 1000000000;
    if (mult > 1) {
      const lc = numStr.lastIndexOf(',');
      const ld = numStr.lastIndexOf('.');
      if (lc > -1 && ld > -1) {
        numStr = lc > ld ? numStr.replace(/\./g, '').replace(',', '.') : numStr.replace(/,/g, '');
      } else if (lc > -1) {
        numStr = numStr.replace(',', '.');
      }
      const v = parseFloat(numStr);
      return Number.isFinite(v) ? Math.max(0, Math.round(v * mult)) : 0;
    }
    const intV = parseInt(numStr.replace(/[.,]/g, ''), 10);
    return Number.isFinite(intV) ? Math.max(0, intV) : 0;
  }

  function parseReactionLabelCount(rawText) {
    const s = String(rawText || '').replace(/\u00A0/g, ' ').trim();
    if (!s || s.length > 90) return 0;
    const andOthers = s.match(/(?:và|and)\s+([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|nghin|triệu|trieu|tr|k|m|n)?)\s*(?:người khác|others?)/i);
    if (andOthers) {
      const base = parseCompactNumber(andOthers[1]);
      if (base > 0) return base + 1;
    }
    if (/^[0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?$/i.test(s)) {
      return parseCompactNumber(s);
    }
    const explicit = s.match(/(?:tất cả cảm xúc|all reactions|cảm xúc|reactions?)[:\s]*([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)/i);
    if (explicit) return parseCompactNumber(explicit[1]);
    return 0;
  }

  function extractPostKey(post) {
    const u = String(post.url || '');
    const pfbid = u.match(/pfbid[A-Za-z0-9]+/);
    if (pfbid) return 'pfbid:' + pfbid[0];
    const numM = u.match(/\/(?:posts|reel|videos|permalink)\/(\d+)|[?&](?:story_fbid|fbid|v)=(\d+)/i);
    if (numM) return 'id:' + (numM[1] || numM[2]);
    if (post.postId && /^\d{6,}$/.test(String(post.postId))) return 'id:' + String(post.postId);
    if (post.postId && String(post.postId).length > 6) return 'pid:' + String(post.postId);
    const capNorm = String(post.caption || '').replace(/\s+/g, ' ').trim().slice(0, 80).toLowerCase();
    if (capNorm) return 'cap:' + capNorm;
    return '';
  }

  function parseRelativeOrDateMs(raw) {
    if (!raw) return 0;
    const s = String(raw).replace(/\u00A0/g, ' ').trim();
    const now = Date.now();

    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) return d.getTime();
    }

    const rel = s.match(/(\d+)\s*(giây|phút|giờ|ngày|tuần|tháng|năm|sec|min|hr|hour|day|week|month|year|s|m|h|d|w|y)(?![\p{L}])/iu);
    if (rel && s.length <= 28) {
      const n = parseInt(rel[1], 10);
      const u = rel[2].toLowerCase();
      if (u === 's' || u.startsWith('giây') || u.startsWith('sec')) return now - n * 1000;
      if (u === 'm' || u.startsWith('phút') || u.startsWith('min')) return now - n * 60000;
      if (u === 'h' || u.startsWith('giờ') || u.startsWith('hr') || u.startsWith('hour')) return now - n * 3600000;
      if (u === 'd' || u.startsWith('ngày') || u.startsWith('day')) return now - n * 86400000;
      if (u === 'w' || u.startsWith('tuần') || u.startsWith('week')) return now - n * 7 * 86400000;
      if (u.startsWith('tháng') || u.startsWith('month')) return now - n * 30 * 86400000;
      if (u === 'y' || u.startsWith('năm') || u.startsWith('year')) return now - n * 365 * 86400000;
    }

    if (/^(?:vừa xong|just now)/i.test(s)) return now;
    if (/^(?:hôm qua|yesterday)/i.test(s)) {
      const tm = s.match(/(\d{1,2}):(\d{2})/);
      const d = new Date(now - 86400000);
      if (tm) d.setHours(parseInt(tm[1], 10), parseInt(tm[2], 10), 0, 0);
      return d.getTime();
    }

    const viDate = s.match(/(\d{1,2})\s+tháng\s+(\d{1,2})(?:[,\s]+(\d{4}))?(?:\s+lúc\s+(\d{1,2}):(\d{2}))?/i);
    if (viDate) {
      const day = parseInt(viDate[1], 10);
      const month = parseInt(viDate[2], 10) - 1;
      const year = viDate[3] ? parseInt(viDate[3], 10) : new Date().getFullYear();
      const hh = viDate[4] ? parseInt(viDate[4], 10) : 12;
      const mm = viDate[5] ? parseInt(viDate[5], 10) : 0;
      const d = new Date(year, month, day, hh, mm, 0, 0);
      if (!isNaN(d.getTime())) return d.getTime();
    }

    const enCleaned = s.replace(/\s+at\s+/i, ' ');
    const parsedEn = Date.parse(enCleaned);
    if (!isNaN(parsedEn)) return parsedEn;

    return 0;
  }

  const INVALID_PAGE_TITLES_RE = /^(?:facebook|thông báo|notifications|menu|đăng nhập|log in|quản lý trang|manage page|meta business suite|trang chủ|home|tạo bài viết|bài viết|giới thiệu|about|cài đặt|settings|bảng điều khiển chuyên nghiệp|professional dashboard|thông tin chi tiết|insights)$/i;

  function extractPageInfo() {
    let pageName = '';
    const mainH1s = Array.from(document.querySelectorAll('[role="main"] h1, h1'));
    for (const h1 of mainH1s) {
      if (h1.closest('[role="navigation"]')) continue;
      const txt = (h1.innerText || h1.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt && txt.length >= 2 && txt.length <= 120 && !INVALID_PAGE_TITLES_RE.test(txt)) {
        pageName = txt;
        break;
      }
    }
    if (!pageName) {
      const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.title || '';
      const cleaned = ogTitle.replace(/\s*[|\-–•]\s*Facebook.*$/i, '').replace(/^\(\d+\)\s*/, '').trim();
      if (cleaned && !INVALID_PAGE_TITLES_RE.test(cleaned)) pageName = cleaned;
    }

    let followersText = '';
    let followersCount = 0;
    let likesText = '';
    let likesCount = 0;

    const headerCandidates = Array.from(document.querySelectorAll('a[href*="followers"], a[href*="friends_likes"], a[href*="likes"], h1 ~ div a, h1 ~ div span'));
    for (const el of headerCandidates.slice(0, 70)) {
      const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 60) continue;
      if (!followersCount && /(?:người theo dõi|followers?)/i.test(txt)) {
        const n = parseCompactNumber(txt);
        if (n > 0) {
          followersCount = n;
          followersText = txt;
        }
      }
      if (!likesCount && /(?:lượt thích|likes?)/i.test(txt)) {
        const n = parseCompactNumber(txt);
        if (n > 0) {
          likesCount = n;
          likesText = txt;
        }
      }
    }

    return {
      name: pageName || 'Fanpage Facebook',
      url: cleanUrl(location.href),
      followersCount,
      followersText,
      likesCount,
      likesText,
      scannedAt: new Date().toISOString()
    };
  }

  function dismissLoginModalIfAny() {
    try {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
      for (const dlg of dialogs) {
        const txt = (dlg.innerText || '').toLowerCase();
        if (/(?:đăng nhập|log in|see more on facebook|xem thêm trên facebook)/i.test(txt)) {
          const closeBtn = dlg.querySelector('[aria-label="Đóng"], [aria-label="Close"], [aria-label="close"]');
          if (closeBtn) closeBtn.click();
        }
      }
    } catch (e) {}
  }

  function drainGraphQLTap() {
    return new Promise((resolve) => {
      const reqId = 'pt_' + Math.random().toString(36).slice(2) + '_' + Date.now();
      let done = false;
      function onMsg(ev) {
        if (ev.source !== window || !ev.data || !ev.data.__fbPageTapRes || ev.data.reqId !== reqId) return;
        done = true;
        window.removeEventListener('message', onMsg);
        resolve(ev.data);
      }
      window.addEventListener('message', onMsg);
      window.postMessage({ __fbPageTapCmd: 'FLUSH', reqId }, '*');
      setTimeout(() => {
        if (!done) {
          window.removeEventListener('message', onMsg);
          resolve({ items: [], lastAt: 0 });
        }
      }, 350);
    });
  }

  function mapReactionKey(raw) {
    const str = String(raw || '').trim();
    if (REACTION_ID_MAP[str]) return REACTION_ID_MAP[str];
    const s = str.toLowerCase();
    if (s.includes('love') || s.includes('yêu') || s.includes('tim')) return 'love';
    if (s.includes('care') || s.includes('thương') || s.includes('support')) return 'care';
    if (s.includes('haha')) return 'haha';
    if (s.includes('wow')) return 'wow';
    if (s.includes('sad') || s.includes('buồn') || s.includes('sorry')) return 'sad';
    if (s.includes('angry') || s.includes('phẫn') || s.includes('anger')) return 'angry';
    if (s.includes('like') || s.includes('thích')) return 'like';
    return '';
  }

  function extractDeepCaption(story) {
    let best = '';
    const cs = story.comet_sections || {};
    const contentStory = (cs.content && cs.content.story) || null;
    const directCandidates = [
      story.message && story.message.text,
      contentStory && contentStory.message && contentStory.message.text,
      cs.message && cs.message.story && cs.message.story.message && cs.message.story.message.text,
      cs.message_container && cs.message_container.story && cs.message_container.story.message && cs.message_container.story.message.text,
      contentStory && contentStory.comet_sections && contentStory.comet_sections.message && contentStory.comet_sections.message.story && contentStory.comet_sections.message.story.message && contentStory.comet_sections.message.story.message.text,
      contentStory && contentStory.comet_sections && contentStory.comet_sections.message_container && contentStory.comet_sections.message_container.story && contentStory.comet_sections.message_container.story.message && contentStory.comet_sections.message_container.story.message.text
    ];
    for (const c of directCandidates) {
      if (typeof c === 'string' && c.trim().length > best.length) best = c.trim();
    }
    if (best.length >= 40) return best;

    const roots = [cs.content, cs.message, cs.message_container].filter((x) => x && typeof x === 'object');
    const stack = [...roots];
    const visited = new Set();
    let steps = 0;
    while (stack.length > 0 && steps < 250) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);
      if (Array.isArray(cur)) {
        for (const x of cur) if (x && typeof x === 'object') stack.push(x);
        continue;
      }
      if (cur.__typename === 'Comment') continue;
      if (cur.message && typeof cur.message.text === 'string' && cur.message.text.trim().length > best.length) {
        best = cur.message.text.trim();
      }
      for (const k of Object.keys(cur)) {
        if (k === 'feedback' || k === 'comments' || k === 'actors' || k === 'attachments') continue;
        if (cur[k] && typeof cur[k] === 'object') stack.push(cur[k]);
      }
    }
    return best;
  }

  function extractDeepFeedbackMetrics(story) {
    const out = {
      reactions: 0,
      comments: 0,
      shares: 0,
      reactionBreakdown: { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 }
    };
    if (!story || typeof story !== 'object') return out;

    const cs = story.comet_sections || {};
    const contentStory = (cs.content && cs.content.story) || null;
    const roots = [
      cs.feedback,
      story.feedback,
      contentStory && contentStory.feedback,
      contentStory && contentStory.comet_sections && contentStory.comet_sections.feedback
    ].filter((r) => r && typeof r === 'object');

    const SKIP_KEYS = new Set([
      'top_level_comments',
      'replies_connection',
      'display_comments',
      'interesting_top_level_comments',
      'comment_list_renderer',
      'actors',
      'attachments',
      'attached_story',
      'viewer_actor',
      'comet_footer_renderer'
    ]);

    const stack = [...roots];
    const visited = new Set();
    let steps = 0;

    while (stack.length > 0 && steps < 900) {
      steps++;
      const node = stack.pop();
      if (!node || typeof node !== 'object' || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (node[i] && typeof node[i] === 'object') stack.push(node[i]);
        }
        continue;
      }

      const tn = String(node.__typename || '');
      if (tn === 'Comment' || tn === 'User' || tn === 'Page') continue;

      if (node.reaction_count && typeof node.reaction_count.count === 'number') {
        out.reactions = Math.max(out.reactions, Math.round(node.reaction_count.count));
      }
      if (node.reactors && typeof node.reactors.count === 'number') {
        out.reactions = Math.max(out.reactions, Math.round(node.reactors.count));
      }
      if (typeof node.i18n_reaction_count === 'string' && node.i18n_reaction_count) {
        const v = parseCompactNumber(node.i18n_reaction_count);
        if (v > out.reactions) out.reactions = v;
      }
      if (node.top_reactions && typeof node.top_reactions === 'object') {
        const edges = Array.isArray(node.top_reactions.edges)
          ? node.top_reactions.edges
          : (Array.isArray(node.top_reactions.summary) ? node.top_reactions.summary : []);
        let sumEdges = 0;
        for (const e of edges) {
          if (!e || typeof e !== 'object') continue;
          const cnt = Number(e.reaction_count || (e.node && e.node.reaction_count) || 0) || 0;
          sumEdges += cnt;
          const key = mapReactionKey(
            (e.node && (e.node.id || e.node.localized_name || e.node.reaction_type)) ||
            e.reaction_type ||
            e.localized_name ||
            e.id
          );
          if (key && cnt > out.reactionBreakdown[key]) {
            out.reactionBreakdown[key] = Math.round(cnt);
          }
        }
        if (sumEdges > out.reactions) out.reactions = Math.round(sumEdges);
      }

      const cCandidates = [
        node.total_comment_count,
        node.comment_count && node.comment_count.total_count,
        node.comments && typeof node.comments.total_count === 'number' ? node.comments.total_count : 0,
        node.comment_rendering_instance && node.comment_rendering_instance.comments && node.comment_rendering_instance.comments.total_count,
        node.comment_rendering_instance_for_feed_location && node.comment_rendering_instance_for_feed_location.comments && node.comment_rendering_instance_for_feed_location.comments.total_count
      ];
      for (const c of cCandidates) {
        if (typeof c === 'number' && Number.isFinite(c) && c > out.comments) {
          out.comments = Math.round(c);
        }
      }
      if (typeof node.i18n_comment_count === 'string' && node.i18n_comment_count) {
        const v = parseCompactNumber(node.i18n_comment_count);
        if (v > out.comments) out.comments = v;
      }

      const sCandidates = [
        node.share_count && node.share_count.count,
        node.reshares && node.reshares.count,
        node.i18n_share_count_num
      ];
      for (const sh of sCandidates) {
        if (typeof sh === 'number' && Number.isFinite(sh) && sh > out.shares) {
          out.shares = Math.round(sh);
        }
      }
      if (typeof node.i18n_share_count === 'string' && node.i18n_share_count) {
        const v = parseCompactNumber(node.i18n_share_count);
        if (v > out.shares) out.shares = v;
      }

      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (SKIP_KEYS.has(k) || k === 'comments') continue;
        const v = node[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }

    return out;
  }

  function inspectSSRAttachments(story, urlStr) {
    const info = { creativeType: 'status', mediaCount: 0, viewVideo: 0 };
    const u = String(urlStr || '').toLowerCase();
    let sawReel = u.includes('/reel/');
    let sawVideo = sawReel || u.includes('/videos/') || u.includes('/watch');
    let sawLink = false;
    let sawPcbAlbum = u.includes('set=pcb.');
    let maxSubCount = 0;
    let anonymousPhotoHits = 0;
    const distinctPhotoIds = new Set();

    const cs = story.comet_sections || {};
    const contentStory = (cs.content && cs.content.story) || null;
    const attached = story.attached_story || (contentStory && contentStory.attached_story) || null;
    const attList = [
      ...(Array.isArray(story.attachments) ? story.attachments : []),
      ...(contentStory && contentStory !== story && Array.isArray(contentStory.attachments) ? contentStory.attachments : []),
      ...(attached && Array.isArray(attached.attachments) ? attached.attachments : [])
    ];

    const stack = [...attList];
    const visited = new Set();
    let steps = 0;

    while (stack.length > 0 && steps < 600) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
      visited.add(cur);

      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) {
          if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
        }
        continue;
      }

      const tn = String(cur.__typename || '').toLowerCase();
      if (cur.is_clip || cur.is_reel || tn.includes('reel') || (typeof cur.permalink_url === 'string' && cur.permalink_url.includes('/reel/'))) {
        sawReel = true;
        sawVideo = true;
      }
      if (tn === 'video' || cur.is_playable || typeof cur.playable_duration_in_ms === 'number') {
        sawVideo = true;
      }
      if (tn === 'photo' || tn === 'image') {
        const pid = String(cur.id || cur.fbid || (cur.image && cur.image.uri) || '').trim();
        if (pid) distinctPhotoIds.add(pid);
        else anonymousPhotoHits++;
      }
      if (tn.includes('externalurl') || tn === 'storyattachmentshare') {
        sawLink = true;
      }
      if (typeof cur.url === 'string') {
        if (/set=pcb\./i.test(cur.url)) sawPcbAlbum = true;
        if (/l\.facebook\.com\/l\.php/i.test(cur.url)) sawLink = true;
      }
      if (typeof cur.set_token === 'string' && /^pcb\./i.test(cur.set_token)) {
        sawPcbAlbum = true;
      }
      if (Array.isArray(cur.style_list)) {
        for (const s of cur.style_list) {
          const sl = String(s).toLowerCase();
          if (sl.includes('album') || sl.includes('multi')) maxSubCount = Math.max(maxSubCount, 2);
          if (sl.includes('video')) sawVideo = true;
          if (sl.includes('share') || sl.includes('link')) sawLink = true;
          if (sl === 'photo' && distinctPhotoIds.size === 0 && anonymousPhotoHits === 0) anonymousPhotoHits = 1;
        }
      }

      const subObj = cur.all_subattachments || cur.subattachments;
      if (subObj && typeof subObj === 'object') {
        const sc = Number(subObj.count) || (Array.isArray(subObj.nodes) ? subObj.nodes.length : 0);
        if (sc > maxSubCount) maxSubCount = sc;
      }

      for (const k of ['play_count', 'video_view_count', 'unified_video_view_count', 'video_play_count', 'video_post_view_count']) {
        if (typeof cur[k] === 'number' && Number.isFinite(cur[k]) && cur[k] > info.viewVideo) {
          info.viewVideo = Math.round(cur[k]);
        }
      }
      for (const k of ['i18n_play_count', 'play_count_text']) {
        if (typeof cur[k] === 'string' && cur[k]) {
          const v = parseCompactNumber(cur[k]);
          if (v > info.viewVideo) info.viewVideo = v;
        }
      }

      const keys = Object.keys(cur);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (k === 'feedback' || k === 'comments' || k === 'owner' || k === 'actors') continue;
        const v = cur[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }

    const photoTotal = Math.max(maxSubCount, distinctPhotoIds.size, anonymousPhotoHits, sawPcbAlbum ? 2 : 0);
    if (sawReel) { info.creativeType = 'reels'; info.mediaCount = 1; }
    else if (sawVideo) { info.creativeType = 'video'; info.mediaCount = 1; }
    else if (photoTotal >= 2 || sawPcbAlbum) { info.creativeType = 'multi_photo'; info.mediaCount = Math.max(2, photoTotal); }
    else if (photoTotal === 1) { info.creativeType = 'photo'; info.mediaCount = 1; }
    else if (sawLink) { info.creativeType = 'link'; }

    return info;
  }

  function harvestInitialSSRStories() {
    const out = [];
    const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
    for (const sc of scripts) {
      const raw = sc.textContent || '';
      if (raw.length < 150) continue;
      if (!/(?:"Story"|"comet_sections"|"permalink_url"|"reaction_count"|"i18n_reaction_count")/i.test(raw)) continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        continue;
      }

      const stack = [parsed];
      const visited = new Set();
      let steps = 0;
      while (stack.length > 0 && steps < 45000) {
        steps++;
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
        visited.add(cur);

        if (Array.isArray(cur)) {
          for (let i = cur.length - 1; i >= 0; i--) {
            if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
          }
          continue;
        }

        const tn = cur.__typename;
        if (
          tn === 'Story' ||
          (cur.comet_sections && (cur.post_id || cur.wwwURL || cur.permalink_url || cur.feedback || cur.comet_sections.feedback)) ||
          (cur.post_id && cur.feedback && (cur.permalink_url || cur.wwwURL || cur.creation_time))
        ) {
          const item = extractSSRStory(cur);
          if (item) {
            out.push(item);
            continue;
          }
        }

        const keys = Object.keys(cur);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (
            k === 'comments' ||
            k === 'top_level_comments' ||
            k === 'replies_connection' ||
            k === 'attached_story' ||
            k === 'parent_story' ||
            k === 'quoted_story' ||
            k === 'reshared_story'
          ) continue;
          const v = cur[k];
          if (v && typeof v === 'object') stack.push(v);
        }
      }
    }
    return out;
  }

  function extractSSRStory(obj) {
    const tn = String(obj.__typename || '');
    if (tn === 'Comment' || tn === 'User' || tn === 'Page') return null;

    const cs = obj.comet_sections || {};
    const contentStory = (cs.content && cs.content.story) || obj;
    const metaStory =
      cs.context_layout &&
      cs.context_layout.story &&
      cs.context_layout.story.comet_sections &&
      Array.isArray(cs.context_layout.story.comet_sections.metadata) &&
      cs.context_layout.story.comet_sections.metadata[0] &&
      cs.context_layout.story.comet_sections.metadata[0].story
        ? cs.context_layout.story.comet_sections.metadata[0].story
        : null;

    const urlRaw = obj.wwwURL || obj.permalink_url || contentStory.wwwURL || contentStory.permalink_url || (metaStory && metaStory.url) || '';
    const postId = String(obj.post_id || contentStory.post_id || (obj.feedback && obj.feedback.subscription_target_id) || obj.id || '').trim();
    if (!urlRaw && !postId) return null;

    const creationSec =
      obj.creation_time ||
      contentStory.creation_time ||
      (cs.timestamp && cs.timestamp.story && cs.timestamp.story.creation_time) ||
      (metaStory && metaStory.creation_time) ||
      0;

    const actors = obj.actors || contentStory.actors || (cs.context_layout && cs.context_layout.story && cs.context_layout.story.actors) || [];
    const pageName = (Array.isArray(actors) && actors[0] && actors[0].name) ? String(actors[0].name).trim() : '';
    const caption = extractDeepCaption(obj);
    const fbMetrics = extractDeepFeedbackMetrics(obj);
    const url = urlRaw ? cleanUrl(urlRaw) : `https://www.facebook.com/${postId}`;
    const attInfo = inspectSSRAttachments(obj, url);

    const createdTimeMs = creationSec > 0 ? (creationSec > 1e12 ? creationSec : creationSec * 1000) : 0;
    if (!caption && !urlRaw && fbMetrics.reactions === 0 && fbMetrics.comments === 0 && fbMetrics.shares === 0 && attInfo.viewVideo === 0) return null;

    const attached = obj.attached_story || (contentStory && contentStory.attached_story) || null;

    return {
      postId,
      url,
      pageName,
      caption,
      isSharedPost: !!attached,
      creativeType: attInfo.creativeType,
      mediaCount: attInfo.mediaCount,
      reactions: fbMetrics.reactions,
      reactionBreakdown: fbMetrics.reactionBreakdown,
      comments: fbMetrics.comments,
      shares: fbMetrics.shares,
      viewVideo: attInfo.viewVideo,
      createdTimeMs,
      createdAt: createdTimeMs > 0 ? new Date(createdTimeMs).toISOString() : '',
      source: 'ssr-json'
    };
  }

  function expandSeeMoreButtonsInVisiblePosts() {
    let clicked = 0;
    const articles = Array.from(document.querySelectorAll('[role="article"]'));
    for (const art of articles) {
      if (art.parentElement && art.parentElement.closest('[role="article"]')) continue;
      if (art.__fbExpandedSeeMore) continue;
      const msgContainer = art.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]') || art;
      const btns = Array.from(msgContainer.querySelectorAll('[role="button"]'));
      for (const b of btns) {
        if (b.closest('[role="article"]') !== art) continue;
        const t = (b.innerText || b.textContent || '').trim();
        if (/^(?:xem thêm|see more)$/i.test(t)) {
          try {
            b.click();
            art.__fbExpandedSeeMore = true;
            clicked++;
          } catch (e) {}
          break;
        }
      }
    }
    return clicked;
  }

  function harvestDomPosts(defaultPageName) {
    const out = [];
    const articles = Array.from(document.querySelectorAll('[role="article"]'));
    for (const art of articles) {
      const parentArt = art.parentElement ? art.parentElement.closest('[role="article"]') : null;
      if (parentArt) continue;
      const aria = String(art.getAttribute('aria-label') || '').toLowerCase();
      if (/^(?:bình luận|comment|phản hồi|reply)/i.test(aria)) continue;

      const links = Array.from(art.querySelectorAll('a[href]'));
      let postUrl = '';
      let createdTimeMs = 0;

      for (const a of links) {
        const href = a.getAttribute('href') || '';
        if (/(?:\/posts\/|\/reel\/|\/videos\/|\/permalink\/|story_fbid=|\/watch\/?\?v=)/i.test(href)) {
          if (!postUrl) postUrl = cleanUrl(href);
          const aLabel = a.getAttribute('aria-label') || a.innerText || '';
          const ts = parseRelativeOrDateMs(aLabel);
          if (ts > 0 && !createdTimeMs) createdTimeMs = ts;
        }
      }
      if (!postUrl) {
        const photoA = links.find((a) => /\/photo\/?\?fbid=|\/photos\//i.test(a.getAttribute('href') || ''));
        if (photoA) postUrl = cleanUrl(photoA.getAttribute('href'));
      }

      if (!createdTimeMs) {
        const abbr = art.querySelector('abbr[data-utime]');
        if (abbr) {
          const ut = parseInt(abbr.getAttribute('data-utime'), 10);
          if (ut > 0) createdTimeMs = ut * 1000;
        }
      }

      // Caption (preserve line breaks so headline vs body works cleanly!)
      let caption = '';
      const msgEl = art.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
      if (msgEl) {
        caption = cleanCaptionText(msgEl.innerText || msgEl.textContent || '');
      } else {
        const dirAutos = Array.from(art.querySelectorAll('[dir="auto"]'));
        const parts = [];
        for (const d of dirAutos) {
          if (d.closest('[role="article"]') !== art) continue;
          const t = cleanCaptionText(d.innerText || '');
          if (t.length >= 12 && !/^(?:thích|like|bình luận|comment|chia sẻ|share|xem thêm|see more|quảng bá bài viết)/i.test(t)) {
            parts.push(t);
            if (parts.join('\n').length > 1200) break;
          }
        }
        caption = cleanCaptionText(parts.join('\n'));
      }

      // Metrics from UFI bar
      let reactions = 0;
      let comments = 0;
      let shares = 0;
      let viewVideo = 0;

      const toolbars = Array.from(art.querySelectorAll('[role="toolbar"]'));
      for (const tb of toolbars) {
        if (tb.closest('[role="article"]') !== art) continue;
        const container = tb.parentElement ? tb.parentElement.parentElement || tb.parentElement : tb;
        const spans = Array.from(container.querySelectorAll('span, div[role="button"]'));
        for (const sp of spans) {
          if (sp.closest('[role="article"]') !== art) continue;
          const txt = (sp.innerText || sp.textContent || '').trim();
          const aLbl = sp.getAttribute('aria-label') || '';
          const v1 = parseReactionLabelCount(txt);
          const v2 = parseReactionLabelCount(aLbl);
          if (v1 > reactions) reactions = v1;
          if (v2 > reactions) reactions = v2;
        }

        const ufiRow = container.parentElement || container;
        const ufiBtns = Array.from(ufiRow.querySelectorAll('div[role="button"], span[role="button"], a[role="link"]'));
        const iconOnlyNums = [];
        for (const b of ufiBtns) {
          if (b.closest('[role="article"]') !== art) continue;
          if (tb.contains(b)) continue;
          const bt = (b.getAttribute('aria-label') || b.innerText || '').replace(/\s+/g, ' ').trim();
          if (!bt || bt.length > 80) continue;
          const cm = bt.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)\s*(?:bình luận|comments?)(?![\p{L}])/iu);
          if (cm) { const v = parseCompactNumber(cm[1]); if (v > comments) comments = v; continue; }
          const sm = bt.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)\s*(?:lượt chia sẻ|chia sẻ|shares?)(?![\p{L}])/iu);
          if (sm) { const v = parseCompactNumber(sm[1]); if (v > shares) shares = v; continue; }
          const vm = bt.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)\s*(?:lượt xem|lượt phát|views?|plays?)(?![\p{L}])/iu);
          if (vm) { const v = parseCompactNumber(vm[1]); if (v > viewVideo) viewVideo = v; continue; }
          if (/^[0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?$/i.test(bt) && b.querySelector('i, svg')) {
            iconOnlyNums.push(parseCompactNumber(bt));
          }
        }
        if (comments === 0 && shares === 0 && iconOnlyNums.length >= 2) {
          comments = iconOnlyNums[0];
          shares = iconOnlyNums[1];
        } else if (comments === 0 && iconOnlyNums.length === 1) {
          comments = iconOnlyNums[0];
        }
      }

      const metricEls = Array.from(art.querySelectorAll('span, div[role="button"], a[role="link"]'));
      for (const el of metricEls) {
        if (el.closest('[role="article"]') !== art) continue;
        const t = (el.getAttribute('aria-label') || el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!t || t.length > 85) continue;

        const rVal = parseReactionLabelCount(el.getAttribute('aria-label') || '');
        if (rVal > reactions) reactions = rVal;

        const cmtM = t.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)\s*(?:bình luận|comments?)(?![\p{L}])/iu);
        if (cmtM) {
          const v = parseCompactNumber(cmtM[1]);
          if (v > comments) comments = v;
        }
        const shareM = t.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)\s*(?:lượt chia sẻ|chia sẻ|shares?)(?![\p{L}])/iu);
        if (shareM) {
          const v = parseCompactNumber(shareM[1]);
          if (v > shares) shares = v;
        }
        const viewM = t.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|triệu|tr|k|m|n)?)\s*(?:lượt xem|lượt phát|views?|plays?)(?![\p{L}])/iu);
        if (viewM) {
          const v = parseCompactNumber(viewM[1]);
          if (v > viewVideo) viewVideo = v;
        }
      }

      // Creative format detection from DOM (including set=pcb., +N badge, and getBoundingClientRect!)
      let creativeType = 'status';
      let mediaCount = 0;
      const uLow = postUrl.toLowerCase();
      const hasVideo = uLow.includes('/reel/') || uLow.includes('/videos/') || !!art.querySelector('video');
      const photoFbids = new Set();
      let sawPcbAlbum = false;
      let plusMoreCount = 0;

      for (const a of links) {
        if (a.closest('[role="article"]') !== art) continue;
        const href = a.getAttribute('href') || '';
        if (/set=pcb\./i.test(href)) sawPcbAlbum = true;
        if (/\/photo\/?\?fbid=|\/photos\//i.test(href)) {
          const fm = href.match(/[?&]fbid=(\d+)/i);
          photoFbids.add(fm ? fm[1] : cleanUrl(href));
          const aTxt = (a.innerText || a.textContent || '').trim();
          const pm = aTxt.match(/^\+\s*(\d+)$/);
          if (pm) plusMoreCount = Math.max(plusMoreCount, parseInt(pm[1], 10));
          const aLbl = a.getAttribute('aria-label') || '';
          const remM = aLbl.match(/(\d+)\s*(?:remaining items?|mục còn lại|ảnh khác)/i);
          if (remM) plusMoreCount = Math.max(plusMoreCount, parseInt(remM[1], 10));
        }
      }

      const bigImgs = Array.from(art.querySelectorAll('img')).filter((img) => {
        if (img.closest('[role="article"]') !== art) return false;
        const src = img.getAttribute('src') || '';
        if (!src || src.startsWith('data:image/svg') || /(?:emoji\.php|rsrc\.php|static\.xx\.fbcdn\.net)/i.test(src)) return false;
        const rect = img.getBoundingClientRect ? img.getBoundingClientRect() : { width: 0, height: 0 };
        const w = Math.max(img.naturalWidth || 0, img.width || 0, parseInt(img.getAttribute('width') || '0', 10), Math.round(rect.width || 0));
        const h = Math.max(img.naturalHeight || 0, img.height || 0, parseInt(img.getAttribute('height') || '0', 10), Math.round(rect.height || 0));
        return (w >= 100 && h >= 80) || img.hasAttribute('data-fb-post-img');
      });

      const hasExtLink = links.some((a) => /l\.facebook\.com\/l\.php/i.test(a.getAttribute('href') || ''));
      const totalDomPhotos = Math.max(photoFbids.size, bigImgs.length) + plusMoreCount;

      if (uLow.includes('/reel/')) {
        creativeType = 'reels';
        mediaCount = 1;
      } else if (hasVideo) {
        creativeType = 'video';
        mediaCount = 1;
      } else if (sawPcbAlbum || totalDomPhotos >= 2) {
        creativeType = 'multi_photo';
        mediaCount = Math.max(2, totalDomPhotos);
      } else if (totalDomPhotos === 1) {
        creativeType = 'photo';
        mediaCount = 1;
      } else if (hasExtLink) {
        creativeType = 'link';
      }

      if (!postUrl && !caption && reactions === 0 && comments === 0 && shares === 0) continue;

      out.push({
        postId: '',
        url: postUrl,
        pageName: defaultPageName,
        caption,
        creativeType,
        mediaCount,
        reactions,
        reactionBreakdown: { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 },
        comments,
        shares,
        viewVideo,
        createdTimeMs,
        createdAt: createdTimeMs > 0 ? new Date(createdTimeMs).toISOString() : '',
        source: 'dom-feed'
      });
    }
    return out;
  }

  function mergePost(store, incoming, orderCounter) {
    const key = extractPostKey(incoming);
    if (!key) return { added: false, item: null };
    const existing = store.get(key);
    if (!existing) {
      const created = Object.assign({ _order: orderCounter.next++ }, incoming);
      store.set(key, created);
      return { added: true, item: created };
    }

    if (incoming.url && (!existing.url || incoming.url.length > existing.url.length)) existing.url = incoming.url;
    if (incoming.postId && !existing.postId) existing.postId = incoming.postId;
    if (incoming.pageName && (!existing.pageName || existing.pageName === 'Fanpage Facebook' || INVALID_PAGE_TITLES_RE.test(existing.pageName))) {
      existing.pageName = incoming.pageName;
    }

    // Prefer longest & non-truncated caption across SSR / GraphQL / expanded DOM
    const incCap = cleanCaptionText(incoming.caption || '');
    const exCap = cleanCaptionText(existing.caption || '');
    if (incCap && (incCap.length > exCap.length || (isTruncatedCaption(existing.caption) && !isTruncatedCaption(incoming.caption)))) {
      existing.caption = incCap;
    }

    if (incoming.isSharedPost) existing.isSharedPost = true;
    if (incoming.reactions > existing.reactions) existing.reactions = incoming.reactions;
    if (incoming.comments > existing.comments) existing.comments = incoming.comments;
    if (incoming.shares > existing.shares) existing.shares = incoming.shares;
    if (incoming.viewVideo > existing.viewVideo) existing.viewVideo = incoming.viewVideo;
    if (incoming.createdTimeMs > 0 && (!existing.createdTimeMs || incoming.source !== 'dom-feed')) {
      existing.createdTimeMs = incoming.createdTimeMs;
      existing.createdAt = new Date(incoming.createdTimeMs).toISOString();
    }

    // Strict creative specificity: NEVER downgrade multi_photo -> photo or video/reels -> photo/status!
    const exPrio = CREATIVE_PRIORITY[existing.creativeType] ?? 0;
    const incPrio = CREATIVE_PRIORITY[incoming.creativeType] ?? 0;
    if (incPrio > exPrio) {
      existing.creativeType = incoming.creativeType;
    }
    existing.mediaCount = Math.max(existing.mediaCount || 0, incoming.mediaCount || 0);

    if (incoming.reactionBreakdown) {
      existing.reactionBreakdown = existing.reactionBreakdown || { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 };
      for (const k of ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry']) {
        if ((incoming.reactionBreakdown[k] || 0) > (existing.reactionBreakdown[k] || 0)) {
          existing.reactionBreakdown[k] = incoming.reactionBreakdown[k];
        }
      }
    }
    return { added: false, item: existing };
  }

  function hasFeedSpinner() {
    const bars = Array.from(document.querySelectorAll('[role="progressbar"]'));
    return bars.some((el) => {
      if (el.hasAttribute('aria-valuenow') || el.hasAttribute('aria-valuemax')) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.top >= -100 && rect.top <= window.innerHeight + 250;
    });
  }

  function sendProgress(pageInfo, store, round, statusText) {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        const postsArr = Array.from(store.values());
        const counts = { photo: 0, multi_photo: 0, video: 0, link: 0, status: 0 };
        for (const p of postsArr) {
          if (p.creativeType === 'reels' || p.creativeType === 'video') counts.video++;
          else if (counts[p.creativeType] !== undefined) counts[p.creativeType]++;
          else counts.status++;
        }
        chrome.runtime.sendMessage({
          action: 'PAGE_SCAN_PROGRESS',
          pageName: pageInfo.name,
          collected: postsArr.length,
          target: MAX_POSTS,
          monthsBack: MONTHS_BACK,
          round,
          counts,
          statusText: statusText || ''
        }, () => { void chrome.runtime.lastError; });
      }
    } catch (e) {}
  }

  dismissLoginModalIfAny();
  const pageInfo = extractPageInfo();
  const store = new Map();
  const orderCounter = { next: 0 };

  let ssrAdded = 0;
  let gqlAdded = 0;
  let domAdded = 0;
  let oldPostsBeyondCutoff = 0;

  function ingestList(list, counterTag) {
    for (const s of list) {
      const res = mergePost(store, s, orderCounter);
      if (res.added) {
        if (counterTag === 'ssr') ssrAdded++;
        else if (counterTag === 'gql') gqlAdded++;
        else domAdded++;
        if (CUTOFF_MS > 0 && res.item && res.item.createdTimeMs > 0 && res.item.createdTimeMs < CUTOFF_MS && store.size > 2) {
          oldPostsBeyondCutoff++;
        }
      }
    }
  }

  // Initial harvest: expand visible "Xem thêm" / "See more" first for full DOM captions!
  if (expandSeeMoreButtonsInVisiblePosts() > 0) await delay(250);
  ingestList(harvestInitialSSRStories(), 'ssr');
  const initTap = await drainGraphQLTap();
  ingestList(initTap.items || [], 'gql');
  ingestList(harvestDomPosts(pageInfo.name), 'dom');

  if (!pageInfo.name || pageInfo.name === 'Fanpage Facebook' || INVALID_PAGE_TITLES_RE.test(pageInfo.name)) {
    for (const p of store.values()) {
      if (p.pageName && p.pageName !== 'Fanpage Facebook' && !INVALID_PAGE_TITLES_RE.test(p.pageName)) {
        pageInfo.name = p.pageName;
        break;
      }
    }
  }

  sendProgress(pageInfo, store, 0, `Khởi tạo: đã thấy ${store.size} bài viết...`);

  let round = 0;
  let idleRounds = 0;
  let lastNewAt = Date.now();
  let lastProgressAt = Date.now();
  let stopReason = 'TARGET_REACHED';

  while (store.size < MAX_POSTS) {
    if (CUTOFF_MS > 0 && oldPostsBeyondCutoff >= 3) {
      stopReason = 'TIME_RANGE_REACHED';
      break;
    }
    if (Date.now() - STARTED_AT > MAX_DURATION_MS) {
      stopReason = 'MAX_DURATION';
      break;
    }
    if (Date.now() - lastNewAt > 25000 && round >= 4) {
      stopReason = 'WATCHDOG_NO_NEW_POSTS';
      break;
    }

    round++;
    dismissLoginModalIfAny();

    const prevCount = store.size;
    const scrollStep = Math.max(950, Math.round((window.innerHeight || 900) * 0.95));
    window.scrollBy(0, scrollStep);
    await delay(950);

    if (hasFeedSpinner()) {
      await delay(1100);
    }

    if (expandSeeMoreButtonsInVisiblePosts() > 0) await delay(200);
    const tapRes = await drainGraphQLTap();
    ingestList(tapRes.items || [], 'gql');
    ingestList(harvestDomPosts(pageInfo.name), 'dom');

    if (store.size > prevCount) {
      idleRounds = 0;
      lastNewAt = Date.now();
    } else {
      idleRounds++;
      if (idleRounds >= 6) {
        stopReason = 'FEED_END_OR_STALLED';
        break;
      }
      window.scrollBy(0, -180);
      await delay(250);
      window.scrollBy(0, scrollStep);
      await delay(700);
    }

    if (Date.now() - lastProgressAt >= 1200) {
      lastProgressAt = Date.now();
      const rangeTag = MONTHS_BACK > 0 ? ` • Lọc ${MONTHS_BACK} tháng` : '';
      sendProgress(pageInfo, store, round, `Đang cuộn vòng ${round} • Thu được ${store.size}/${MAX_POSTS} bài${rangeTag}`);
    }
  }

  if (!pageInfo.name || pageInfo.name === 'Fanpage Facebook' || INVALID_PAGE_TITLES_RE.test(pageInfo.name)) {
    for (const p of store.values()) {
      if (p.pageName && p.pageName !== 'Fanpage Facebook' && !INVALID_PAGE_TITLES_RE.test(p.pageName)) {
        pageInfo.name = p.pageName;
        break;
      }
    }
  }

  let finalized = Array.from(store.values())
    .map((p) => {
      const normalizedType = ['photo', 'multi_photo', 'video', 'reels', 'link', 'status'].includes(p.creativeType)
        ? p.creativeType
        : 'status';
      return {
        postId: p.postId || '',
        url: p.url || pageInfo.url,
        pageName: (p.pageName && !INVALID_PAGE_TITLES_RE.test(p.pageName)) ? p.pageName : pageInfo.name,
        caption: cleanCaptionText(p.caption || ''),
        isSharedPost: !!p.isSharedPost,
        creativeType: normalizedType,
        postType: normalizedType === 'multi_photo' ? 'photo' : normalizedType,
        mediaCount: p.mediaCount || (normalizedType === 'multi_photo' ? 2 : (normalizedType === 'status' || normalizedType === 'link' ? 0 : 1)),
        reactions: Math.max(0, Number(p.reactions) || 0),
        reactionBreakdown: p.reactionBreakdown || { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 },
        comments: Math.max(0, Number(p.comments) || 0),
        shares: Math.max(0, Number(p.shares) || 0),
        viewPost: 0,
        viewVideo: Math.max(0, Number(p.viewVideo) || 0),
        createdTimeMs: p.createdTimeMs || 0,
        createdAt: p.createdAt || '',
        source: p.source || 'extension-page-feed',
        _order: p._order
      };
    });

  if (CUTOFF_MS > 0) {
    finalized = finalized.filter((p) => !p.createdTimeMs || p.createdTimeMs >= CUTOFF_MS);
  }

  const allPosts = finalized
    .sort((a, b) => {
      if (a.createdTimeMs && b.createdTimeMs) return b.createdTimeMs - a.createdTimeMs;
      return a._order - b._order;
    })
    .slice(0, MAX_POSTS)
    .map(({ _order, ...rest }) => rest);

  sendProgress(pageInfo, store, round, `Đã thu thập ${allPosts.length} bài — đang bổ sung lượt xem Video/Reels...`);

  return {
    ok: true,
    data: {
      pageInfo,
      posts: allPosts
    },
    debug: {
      rounds: round,
      stopReason,
      monthsBack: MONTHS_BACK,
      ssrAdded,
      gqlAdded,
      domAdded,
      totalCollected: allPosts.length,
      durationMs: Date.now() - STARTED_AT
    }
  };
})();
