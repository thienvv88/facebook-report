(function () {
  if (window.__FB_CMT_TAP_INSTALLED__) return;
  window.__FB_CMT_TAP_INSTALLED__ = true;
  window.__FB_CMT_TAP_BUFFER__ = window.__FB_CMT_TAP_BUFFER__ || [];
  window.__FB_CMT_TAP_LAST_AT__ = window.__FB_CMT_TAP_LAST_AT__ || 0;

  const MAX_BUFFER = 12000;

  function extractPostIdFromCommentToken(raw) {
    const candidate = String(raw || '').trim();
    if (!candidate) return '';
    if (/^[A-Za-z0-9+/=_-]+$/.test(candidate) && candidate.length >= 8) {
      try {
        const b64 = candidate.replace(/-/g, '+').replace(/_/g, '/');
        const decoded = atob(b64);
        const m = decoded.match(/(?:comment|feedback):(\d+)[_:]/i);
        if (m && m[1]) return m[1];
      } catch (e) {}
    }
    return '';
  }

  function extractUrlTokens(urlStr) {
    const tokens = [];
    if (!urlStr) return tokens;
    const s = String(urlStr);
    const pfbidMatches = s.match(/pfbid[A-Za-z0-9]+/g);
    if (pfbidMatches) {
      for (const m of pfbidMatches) tokens.push(m);
    }
    const numPatterns = [
      /\/reel\/(\d+)/i,
      /\/videos\/(\d+)/i,
      /\/live\/(\d+)/i,
      /\/posts\/(\d+)/i,
      /[?&]multi_permalinks=(\d+)/i,
      /[?&]fbid=(\d+)/i,
      /[?&]story_fbid=(\d+)/i,
      /[?&]v=(\d+)/i
    ];
    for (const rx of numPatterns) {
      const m = s.match(rx);
      if (m && m[1] && !tokens.includes(m[1])) tokens.push(m[1]);
    }
    const cmtParamM = s.match(/[?&](?:comment_id|reply_comment_id)=([^&#]+)/i);
    if (cmtParamM && cmtParamM[1]) {
      const decodedPostId = extractPostIdFromCommentToken(decodeURIComponent(cmtParamM[1]));
      if (decodedPostId && !tokens.includes(decodedPostId)) tokens.push(decodedPostId);
    }
    return tokens;
  }

  function extractStrictPostTokens(urlStr) {
    const tokens = [];
    if (urlStr) {
      const s = String(urlStr);
      const pfbidMatches = s.match(/pfbid[A-Za-z0-9]+/g);
      if (pfbidMatches) {
        for (const m of pfbidMatches) tokens.push(m);
      }
      const numPatterns = [
        /\/posts\/(\d+)/i,
        /\/reel\/(\d+)/i,
        /\/videos\/(\d+)/i,
        /\/live\/(\d+)/i,
        /[?&]multi_permalinks=(\d+)/i,
        /[?&]story_fbid=(\d+)/i,
        /[?&]v=(\d+)/i
      ];
      for (const rx of numPatterns) {
        const m = s.match(rx);
        if (m && m[1] && !tokens.includes(m[1])) tokens.push(m[1]);
      }
    }
    return tokens;
  }

  function extractDecodedFeedbackPostId(urlStr, objId) {
    if (objId) {
      const idFromObj = extractPostIdFromCommentToken(objId);
      if (idFromObj) return idFromObj;
    }
    if (urlStr) {
      const cmtParamM = String(urlStr).match(/[?&](?:comment_id|reply_comment_id)=([^&#]+)/i);
      if (cmtParamM && cmtParamM[1]) {
        const idFromParam = extractPostIdFromCommentToken(decodeURIComponent(cmtParamM[1]));
        if (idFromParam) return idFromParam;
      }
    }
    return '';
  }

  function matchesTargetPost(commentUrl, responseText, objId) {
    const pageTokens = extractUrlTokens(location.href || '');
    if (pageTokens.length === 0) {
      const ogUrl = document.querySelector('meta[property="og:url"]')?.getAttribute('content') || '';
      if (ogUrl) pageTokens.push(...extractUrlTokens(ogUrl));
    }
    // Positive match via decoded Base64 comment:<postId>_<cmtId> (never used for false-conflict rejection because video feedback_id can differ from video_id)
    const decodedPostId = extractDecodedFeedbackPostId(commentUrl || '', objId || '');
    if (decodedPostId && pageTokens.includes(decodedPostId)) {
      return true;
    }

    const cmtTokens = extractStrictPostTokens(commentUrl || '');
    if (pageTokens.length > 0 && cmtTokens.length > 0) {
      return cmtTokens.some((t) => pageTokens.includes(t));
    }

    if (/(?:top_level_comments|replies_connection|comment_list_renderer|comment_rendering_instance|live_video_comments|live_video_comment_events|display_comments|vod_comments|"__typename"\s*:\s*"(?:Comment|LiveVideoComment)"|comments)/i.test(responseText || '')) {
      return true;
    }
    return false;
  }

  function formatUnixTs(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return '';
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    const pad = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function extractParentIdFromUrl(urlStr) {
    if (!urlStr || !String(urlStr).includes('reply_comment_id=')) return '';
    try {
      const u = new URL(String(urlStr), 'https://www.facebook.com');
      return u.searchParams.get('comment_id') || '';
    } catch (e) {
      const m = String(urlStr).match(/[?&]comment_id=([^&#]+)/i);
      return m ? decodeURIComponent(m[1]) : '';
    }
  }

  function extractReactionCount(feedback) {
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

  function cleanPhotoUrl(raw) {
    if (!raw) return '';
    try {
      const u = new URL(String(raw), 'https://www.facebook.com');
      for (const k of Array.from(u.searchParams.keys())) {
        if (['fbclid', '__tn__', 'mibextid', 'rdid', 'ref'].includes(k) || k.startsWith('__cft__') || k.startsWith('utm_')) {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    } catch (e) {
      return String(raw);
    }
  }

  function extractCommentAttachments(commentObj) {
    const out = [];
    const seen = new Set();
    if (!commentObj || !Array.isArray(commentObj.attachments)) return out;

    function pushImg(src, photoUrl, alt) {
      const cleanSrc = String(src || '').trim();
      if (!cleanSrc || cleanSrc.startsWith('data:image/svg')) return;
      if (/(?:emoji\.php|\/images\/emoji|rsrc\.php|static\.xx\.fbcdn\.net\/images)/i.test(cleanSrc)) return;
      const cleanPUrl = photoUrl ? cleanPhotoUrl(photoUrl) : '';
      const fbidM = cleanPUrl.match(/[?&]fbid=(\d+)/i);
      const dedup = fbidM ? `fbid:${fbidM[1]}` : (cleanPUrl || cleanSrc);
      if (seen.has(dedup)) return;
      seen.add(dedup);
      out.push({ src: cleanSrc, photoUrl: cleanPUrl, alt: String(alt || '').trim() });
    }

    for (const att of commentObj.attachments) {
      if (!att || typeof att !== 'object') continue;
      const stAtt = att.style_type_renderer && att.style_type_renderer.attachment ? att.style_type_renderer.attachment : null;
      const nodes = [stAtt, att].filter(Boolean);
      for (const n of nodes) {
        const media = n.media || n.target || n;
        if (!media || typeof media !== 'object') continue;
        const src =
          (media.photo_image && media.photo_image.uri) ||
          (media.image && media.image.uri) ||
          (media.fallback_image && media.fallback_image.uri) ||
          (media.preferred_thumbnail && media.preferred_thumbnail.image && media.preferred_thumbnail.image.uri) ||
          (media.thumbnailImage && media.thumbnailImage.uri) ||
          (typeof media.url === 'string' && /\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(media.url) ? media.url : '') ||
          '';
        let photoUrl = n.url || att.url || '';
        if (!photoUrl && media.id && /^\d+$/.test(String(media.id))) {
          photoUrl = `https://www.facebook.com/photo.php?fbid=${media.id}`;
        }
        if (src) {
          pushImg(src, photoUrl, media.accessibility_caption || n.title_with_entities?.text || '');
        }
      }
    }
    return out;
  }

  function cleanUrl(raw) {
    if (!raw) return '';
    try {
      const u = new URL(String(raw), 'https://www.facebook.com');
      const stripKeys = ['comment_id', 'reply_comment_id', 'fbclid', '__tn__', 'mibextid', 'rdid', 'ref', 'notif_id', 'notif_t'];
      for (const k of Array.from(u.searchParams.keys())) {
        if (stripKeys.includes(k) || k.startsWith('__cft__') || k.startsWith('utm_')) {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    } catch (e) {
      return String(raw);
    }
  }

  function extractCommentsFromGraphQLText(text) {
    if (!text || typeof text !== 'string') return;
    if (!/(?:Comment|body|preferred_body|author|top_level_comments|replies_connection|live_video_comments|display_comments|vod_comments|comment_id)/i.test(text)) return;

    const lines = text.split('\n');
    const items = [];

    for (let li = 0; li < lines.length; li++) {
      let line = lines[li].trim();
      if (!line) continue;
      if (line.startsWith('for (;;);')) {
        line = line.slice(9).trim();
      }
      if (!line || (line[0] !== '{' && line[0] !== '[')) continue;

      let parsed = null;
      try {
        parsed = JSON.parse(line);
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

        const bodyTextObj = (obj.body && typeof obj.body.text === 'string')
          ? obj.body
          : ((obj.preferred_body && typeof obj.preferred_body.text === 'string') ? obj.preferred_body : null);
        const isCommentNode =
          obj.__typename === 'Comment' ||
          obj.__typename === 'LiveVideoComment' ||
          (bodyTextObj &&
            obj.author &&
            typeof obj.author.name === 'string' &&
            (obj.created_time || obj.legacy_fbid || obj.id || obj.url));

        let nextReplyParent = cur.replyParentAuthor;
        let nextInReply = cur.inReply;
        let nextParentCommentId = cur.parentCommentId;

        if (isCommentNode) {
          const commentUrl = String(
            obj.url ||
            obj.permalink_url ||
            (obj.feedback && obj.feedback.url) ||
            ''
          );

          if (matchesTargetPost(commentUrl, line, obj.id || obj.legacy_fbid || '')) {
            const commentId = String(obj.legacy_fbid || obj.id || '');
            const authorName = (obj.author && obj.author.name) ? String(obj.author.name).trim() : '';
            const rawAuthorUrl =
              (obj.author && (obj.author.url || obj.author.uri)) ||
              (obj.author && obj.author.id ? `https://www.facebook.com/${obj.author.id}` : '');
            const authorUrl = rawAuthorUrl ? cleanUrl(rawAuthorUrl) : '';
            const commentText = bodyTextObj ? bodyTextObj.text : '';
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
                  extractParentIdFromUrl(commentUrl) ||
                  ''
                )
              : '';
            const replyTo = String(
              (obj.reply_parent_comment && obj.reply_parent_comment.author && obj.reply_parent_comment.author.name) ||
              (isReply ? cur.replyParentAuthor : '') ||
              ''
            ).trim();
            const reactions = extractReactionCount(obj.feedback);
            const rawCreated = Number(obj.created_time);
            const createdTimeMs = Number.isFinite(rawCreated) && rawCreated > 0
              ? (rawCreated > 1e12 ? rawCreated : rawCreated * 1000)
              : 0;
            const timestamp = createdTimeMs > 0 ? formatUnixTs(createdTimeMs) : '';
            const images = extractCommentAttachments(obj);

            if (commentText || authorName || images.length > 0) {
              items.push({
                commentId,
                parentCommentId,
                authorName: authorName || 'Người dùng Facebook',
                authorUrl,
                commentText,
                images,
                isReply,
                replyTo,
                reactions,
                timestamp,
                createdTimeMs,
                commentUrl,
                source: 'graphql'
              });
            }
            if (authorName) {
              nextReplyParent = authorName;
            }
            if (!isReply && commentId) {
              nextParentCommentId = commentId;
            }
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

    if (items.length > 0) {
      const buf = window.__FB_CMT_TAP_BUFFER__;
      for (const it of items) {
        if (buf.length >= MAX_BUFFER) buf.shift();
        buf.push(it);
      }
      window.__FB_CMT_TAP_LAST_AT__ = Date.now();
      try {
        window.postMessage({ __FB_CMT_TAP__: true, items }, '*');
      } catch (e) {}
    }
  }

  // Flush buffered MAIN-world GraphQL comments when ISOLATED-world scraper requests them
  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const msg = event && event.data;
    if (msg && msg.__FB_CMT_TAP_FLUSH__) {
      const buf = window.__FB_CMT_TAP_BUFFER__;
      if (Array.isArray(buf) && buf.length > 0) {
        try {
          window.postMessage({ __FB_CMT_TAP__: true, items: buf.slice() }, '*');
        } catch (e) {}
      }
    }
  });

  // Passive read-only tap on window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const p = origFetch.apply(this, arguments);
      try {
        const reqUrl = typeof input === 'string'
          ? input
          : (input && typeof input.url === 'string' ? input.url : String(input || ''));
        if (reqUrl.includes('/api/graphql')) {
          p.then((res) => {
            try {
              if (res && typeof res.clone === 'function') {
                res.clone().text().then((txt) => {
                  try { extractCommentsFromGraphQLText(txt); } catch (e) {}
                }).catch(() => {});
              }
            } catch (e) {}
          }).catch(() => {});
        }
      } catch (e) {}
      return p;
    };
  }

  // Passive read-only tap on XMLHttpRequest
  const OrigXHR = window.XMLHttpRequest;
  if (OrigXHR && OrigXHR.prototype) {
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;

    OrigXHR.prototype.open = function (method, url) {
      try {
        this.__fbCmtTapUrl__ = url ? String(url) : '';
      } catch (e) {}
      return origOpen.apply(this, arguments);
    };

    OrigXHR.prototype.send = function () {
      try {
        if (this.__fbCmtTapUrl__ && this.__fbCmtTapUrl__.includes('/api/graphql')) {
          this.addEventListener('load', function () {
            try {
              if (typeof this.responseText === 'string') {
                extractCommentsFromGraphQLText(this.responseText);
              }
            } catch (e) {}
          });
        }
      } catch (e) {}
      return origSend.apply(this, arguments);
    };
  }
})();
