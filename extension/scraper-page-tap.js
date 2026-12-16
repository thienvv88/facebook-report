(function () {
  if (window.__FB_PAGE_TAP_INSTALLED__) return;
  window.__FB_PAGE_TAP_INSTALLED__ = true;
  window.__FB_PAGE_TAP_BUFFER__ = window.__FB_PAGE_TAP_BUFFER__ || [];
  window.__FB_PAGE_TAP_LAST_AT__ = window.__FB_PAGE_TAP_LAST_AT__ || 0;

  const MAX_BUFFER = 1000;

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

  function parseCompactNum(raw) {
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

    // Bounded walk on content/message subtrees only (skip feedback/comments)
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
        const v = parseCompactNum(node.i18n_reaction_count);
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
        const v = parseCompactNum(node.i18n_comment_count);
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
        const v = parseCompactNum(node.i18n_share_count);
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

  // Deeply walk Story's attachments subtree to accurately distinguish
  // reels > video > multi_photo (all_subattachments / subattachments / set=pcb. / >=2 photos) > photo > link > status
  function inspectAttachments(story, urlStr) {
    const info = {
      creativeType: 'status',
      mediaCount: 0,
      viewVideo: 0,
      hasExternalLink: false
    };
    const u = String(urlStr || '').toLowerCase();
    let sawReel = u.includes('/reel/');
    let sawVideo = sawReel || u.includes('/videos/') || u.includes('/watch');
    let sawLink = false;
    let sawPcbAlbum = u.includes('set=pcb.');
    let maxSubCount = 0;
    let anonymousPhotoHits = 0;
    const distinctPhotoIds = new Set();

    const attList = [];
    if (Array.isArray(story.attachments)) attList.push(...story.attachments);
    const contentStory = story.comet_sections && story.comet_sections.content && story.comet_sections.content.story;
    if (contentStory && contentStory !== story && Array.isArray(contentStory.attachments)) {
      attList.push(...contentStory.attachments);
    }
    const attached = story.attached_story || (contentStory && contentStory.attached_story) || null;
    if (attached && Array.isArray(attached.attachments)) {
      attList.push(...attached.attachments);
    }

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
          const v = parseCompactNum(cur[k]);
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

    if (sawReel) {
      info.creativeType = 'reels';
      info.mediaCount = 1;
    } else if (sawVideo) {
      info.creativeType = 'video';
      info.mediaCount = 1;
    } else if (photoTotal >= 2 || sawPcbAlbum) {
      info.creativeType = 'multi_photo';
      info.mediaCount = Math.max(2, photoTotal);
    } else if (photoTotal === 1) {
      info.creativeType = 'photo';
      info.mediaCount = 1;
    } else if (sawLink) {
      info.creativeType = 'link';
      info.hasExternalLink = true;
    }

    return info;
  }

  function extractStoryObject(obj) {
    if (!obj || typeof obj !== 'object') return null;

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

    const urlRaw =
      obj.wwwURL ||
      obj.permalink_url ||
      contentStory.wwwURL ||
      contentStory.permalink_url ||
      (metaStory && metaStory.url) ||
      '';

    const postId = String(
      obj.post_id ||
      contentStory.post_id ||
      (obj.feedback && obj.feedback.subscription_target_id) ||
      obj.id ||
      ''
    ).trim();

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
    const url = urlRaw ? cleanUrl(urlRaw) : (postId ? `https://www.facebook.com/${postId}` : '');
    const metrics = extractDeepFeedbackMetrics(obj);
    const attInfo = inspectAttachments(obj, url);

    const createdTimeMs = creationSec > 0 ? (creationSec > 1e12 ? creationSec : creationSec * 1000) : 0;
    const createdAt = createdTimeMs > 0 ? new Date(createdTimeMs).toISOString() : '';

    if (!caption && !urlRaw && metrics.reactions === 0 && metrics.comments === 0 && metrics.shares === 0 && attInfo.viewVideo === 0) {
      return null;
    }

    const attached = obj.attached_story || (contentStory && contentStory.attached_story) || null;
    const isSharedPost = !!attached;

    return {
      postId,
      url,
      pageName,
      caption,
      isSharedPost,
      creativeType: attInfo.creativeType,
      mediaCount: attInfo.mediaCount,
      reactions: metrics.reactions,
      reactionBreakdown: metrics.reactionBreakdown,
      comments: metrics.comments,
      shares: metrics.shares,
      viewVideo: attInfo.viewVideo,
      createdTimeMs,
      createdAt,
      source: 'graphql-tap'
    };
  }

  function walkForStories(root, out) {
    const stack = [root];
    const visited = new Set();
    let steps = 0;

    while (stack.length > 0 && steps < 55000) {
      steps++;
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object') continue;
      if (visited.has(cur)) continue;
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
        const story = extractStoryObject(cur);
        if (story) {
          out.push(story);
          // Do NOT recurse inside an extracted Story — prevents attached_story / inner content.story
          // from being emitted as fake 0-reaction ghost posts!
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

  function processGraphQLText(text) {
    if (!text || text.length < 60) return;
    if (!/(?:"Story"|"comet_sections"|"post_id"|"permalink_url"|"reaction_count"|"share_count"|"i18n_reaction_count")/i.test(text)) return;

    const extracted = [];
    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || (line[0] !== '{' && line[0] !== '[')) continue;
      try {
        const parsed = JSON.parse(line);
        walkForStories(parsed, extracted);
      } catch (e) {}
    }

    if (extracted.length > 0) {
      for (const item of extracted) {
        if (window.__FB_PAGE_TAP_BUFFER__.length < MAX_BUFFER) {
          window.__FB_PAGE_TAP_BUFFER__.push(item);
        }
      }
      window.__FB_PAGE_TAP_LAST_AT__ = Date.now();
    }
  }

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url ? args[0].url : '');
      const promise = origFetch.apply(this, args);
      if (reqUrl && /\/api\/graphql|\/graphql/i.test(reqUrl)) {
        promise
          .then((resp) => {
            try {
              const cloned = resp.clone();
              cloned.text().then(processGraphQLText).catch(() => {});
            } catch (e) {}
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__fbPageTapUrl = typeof url === 'string' ? url : '';
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      if (this.__fbPageTapUrl && /\/api\/graphql|\/graphql/i.test(this.__fbPageTapUrl)) {
        this.addEventListener('load', function () {
          try {
            if (typeof this.responseText === 'string') {
              processGraphQLText(this.responseText);
            }
          } catch (e) {}
        });
      }
      return origSend.apply(this, arguments);
    };
  }

  window.addEventListener('message', function (ev) {
    if (ev.source !== window || !ev.data || ev.data.__fbPageTapCmd !== 'FLUSH') return;
    const items = window.__FB_PAGE_TAP_BUFFER__.splice(0, window.__FB_PAGE_TAP_BUFFER__.length);
    try {
      window.postMessage(
        {
          __fbPageTapRes: true,
          reqId: ev.data.reqId,
          items,
          lastAt: window.__FB_PAGE_TAP_LAST_AT__ || 0
        },
        '*'
      );
    } catch (e) {}
  });
})();
