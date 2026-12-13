(function () {
  const MAX_JSON_NODES = 150000;
  const MAX_JSON_DEPTH = 45;

  function parseCompactNumber(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return Math.max(0, Math.round(raw));
    }
    if (raw == null) return 0;
    let s = String(raw).trim();
    if (!s) return 0;
    s = s.replace(/\u00A0/g, ' ').toLowerCase();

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
        if (lastComma > lastDot) {
          numStr = numStr.replace(/\./g, '').replace(',', '.');
        } else {
          numStr = numStr.replace(/,/g, '');
        }
      } else if (lastComma > -1) {
        numStr = numStr.replace(',', '.');
      }
      const val = parseFloat(numStr);
      return Number.isFinite(val) ? Math.max(0, Math.round(val * multiplier)) : 0;
    }

    numStr = numStr.replace(/[.,]/g, '');
    const intVal = parseInt(numStr, 10);
    return Number.isFinite(intVal) ? Math.max(0, intVal) : 0;
  }

  function parsePeopleSummary(text) {
    if (!text) return 0;
    const s = String(text).replace(/\u00A0/g, ' ').trim();
    const m = s.match(/^(.+?)\s+(?:và|and)\s+([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?)\s+(?:người khác|others?)(?![\p{L}])/iu);
    if (!m) return 0;
    const prefixNames = m[1].split(',').map((p) => p.trim()).filter(Boolean).length;
    const restCount = parseCompactNumber(m[2]);
    return prefixNames + restCount;
  }

  function detectMediaInTarget(targetContainer) {
    let hasVideo = false;
    let hasPhoto = false;
    if (!targetContainer) return { hasVideo, hasPhoto };

    const videos = targetContainer.querySelectorAll('video');
    for (const v of videos) {
      if (!isExcludedNode(v, targetContainer)) {
        hasVideo = true;
        break;
      }
    }

    if (findFirstNonExcluded(targetContainer, 'a[href*="/photo"], a[href*="fbid="]', targetContainer)) {
      hasPhoto = true;
    } else {
      const imgs = targetContainer.querySelectorAll('img');
      for (const img of imgs) {
        if (isExcludedNode(img, targetContainer)) continue;
        const src = (img.getAttribute('src') || '').toLowerCase();
        if (!src || src.startsWith('data:image/svg')) continue;
        const w = img.naturalWidth || img.width || 0;
        if ((src.includes('scontent') || src.includes('fbcdn')) && w >= 180) {
          hasPhoto = true;
          break;
        }
      }
    }
    return { hasVideo, hasPhoto };
  }

  function detectPostType(url, targetContainer, tier1Meta) {
    const u = (url || '').toLowerCase();
    if (u.includes('/reel/') || u.includes('/reels/') || document.querySelector('[data-pagelet="Reels"]')) return 'reels';
    const media = detectMediaInTarget(targetContainer);
    const hasVideoFromMeta = !!(tier1Meta && (tier1Meta.durationSec > 0 || tier1Meta.videoViews > 0));
    if (u.includes('/watch') || u.includes('/videos/') || u.includes('fb.watch') || media.hasVideo || hasVideoFromMeta) {
      return 'video';
    }
    if (u.includes('/groups/')) return 'group';
    if (u.includes('/photo') || u.includes('fbid=') || media.hasPhoto) return 'photo';
    return 'post';
  }

  function getMetaContent(prop) {
    const el =
      document.querySelector(`meta[property="${prop}"]`) ||
      document.querySelector(`meta[name="${prop}"]`);
    return el ? (el.getAttribute('content') || '').trim() : '';
  }

  function extractMetaMetrics() {
    const ogTitle = getMetaContent('og:title');
    const twitterTitle = getMetaContent('twitter:title');
    const ogImageAlt = getMetaContent('og:image:alt');
    const twitterImageAlt = getMetaContent('twitter:image:alt');
    const sources = [ogTitle, twitterTitle, ogImageAlt, twitterImageAlt].filter(Boolean);

    let views = 0;
    for (const src of sources) {
      const m = src.match(/([0-9]+(?:[.,][0-9]+)*\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?)\s*(?:views?|plays?|lượt xem|lượt phát)(?![\p{L}])/iu);
      if (m) {
        const val = parseCompactNumber(m[1]);
        if (val > views) views = val;
      }
    }

    let metaPageName = '';
    if (ogTitle) {
      const parts = ogTitle.split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2 && /(views?|plays?|lượt xem|reactions?|cảm xúc|bình luận|comments?)/i.test(parts[0])) {
        metaPageName = parts[parts.length - 1];
      } else if (parts.length > 0) {
        metaPageName = parts[0].split(' - ')[0].trim();
      }
    }

    return { views, metaPageName };
  }

  function getTargetIdentifiers() {
    const urls = [location.href || '', getMetaContent('og:url')].filter(Boolean);
    const pfbids = new Set();
    const numericIds = new Set();

    for (const rawUrl of urls) {
      const pfbMatches = rawUrl.match(/pfbid[0-9a-zA-Z]+/g) || [];
      for (const p of pfbMatches) pfbids.add(p);

      try {
        const u = new URL(rawUrl, location.origin);
        const path = u.pathname || '';
        const priorityPatterns = [
          /\/posts\/(?:[^/]+\/)?(\d{6,})/i,
          /\/videos\/(?:[^/]+\/)?(\d{6,})/i,
          /\/reels?\/(\d{6,})/i,
          /\/permalink\/(\d{6,})/i
        ];
        for (const re of priorityPatterns) {
          const m = path.match(re);
          if (m) numericIds.add(m[1]);
        }
        const qKeys = ['story_fbid', 'v', 'multi_permalinks', 'fbid'];
        for (const k of qKeys) {
          const val = u.searchParams.get(k);
          if (val && /^\d{6,}$/.test(val)) numericIds.add(val);
        }
      } catch (e) {
        const fallbackMatches = rawUrl.match(/\b\d{8,}\b/g) || [];
        for (const m of fallbackMatches) numericIds.add(m);
      }
    }

    return {
      pfbids: Array.from(pfbids),
      numericIds: Array.from(numericIds)
    };
  }

  function safeBase64Decode(str) {
    if (typeof str !== 'string' || str.length < 4 || str.length > 256) return '';
    if (!/^[A-Za-z0-9+/=_-]+$/.test(str)) return '';
    try {
      const norm = str.replace(/-/g, '+').replace(/_/g, '/');
      return atob(norm);
    } catch (e) {
      return '';
    }
  }

  function checkBlockers() {
    const bodyText = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 6000);
    const href = location.href || '';

    if (/\/checkpoint\//i.test(href)) {
      return {
        errorCode: 'CHECKPOINT',
        errorMessage: 'Facebook yêu cầu xác minh tài khoản (Checkpoint) trên tab Chrome.'
      };
    }

    const unavailablePatterns = [
      /nội dung này hiện không hiển thị/i,
      /bạn hiện không xem được nội dung này/i,
      /this content isn['’]t available right now/i,
      /the link you followed may be broken/i,
      /trang này không hiển thị/i
    ];
    for (const re of unavailablePatterns) {
      if (re.test(bodyText)) {
        return {
          errorCode: 'UNAVAILABLE',
          errorMessage: 'Bài viết không công khai, đã bị xoá hoặc giới hạn quyền xem.'
        };
      }
    }

    const hasMainStory = !!document.querySelector('[role="main"], [role="article"], video');
    const loginWall =
      (/\/login/i.test(href) || !!document.querySelector('form[action*="login"]')) &&
      !hasMainStory;
    if (loginWall) {
      return {
        errorCode: 'LOGIN_WALL',
        errorMessage: 'Facebook yêu cầu đăng nhập để xem bài viết này. Hãy đăng nhập Facebook trên Chrome rồi thử lại.'
      };
    }
    return null;
  }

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

  function mapReactionKey(rawType) {
    const raw = String(rawType || '').trim();
    if (REACTION_ID_MAP[raw]) return REACTION_ID_MAP[raw];
    const t = raw.toUpperCase();
    if (t.includes('LOVE') || t.includes('YÊU THÍCH')) return 'love';
    if (t.includes('CARE') || t.includes('SUPPORT') || t.includes('THƯƠNG')) return 'care';
    if (t.includes('HAHA')) return 'haha';
    if (t.includes('WOW')) return 'wow';
    if (t.includes('SAD') || t.includes('SORRY') || t.includes('BUỒN')) return 'sad';
    if (t.includes('ANGRY') || t.includes('PHẪN NỘ')) return 'angry';
    if (t.includes('LIKE') || t.includes('THÍCH')) return 'like';
    return null;
  }

  function scalarMatchesTarget(obj, targetIds) {
    if (!obj || typeof obj !== 'object') return false;
    const strFields = [
      obj.post_id,
      obj.id,
      obj.video_id,
      obj.legacy_fbid,
      obj.subscription_target_id,
      obj.story_fbid,
      obj.target_id,
      obj.feedback_id,
      obj.url,
      obj.wwwURL,
      obj.permalink_url
    ];

    for (const f of strFields) {
      if (typeof f !== 'string' && typeof f !== 'number') continue;
      const val = String(f);
      for (const pfb of targetIds.pfbids) {
        if (val.includes(pfb)) return true;
      }
      for (const nid of targetIds.numericIds) {
        if (val === nid || val.includes('/' + nid) || val.includes('=' + nid) || val.includes(':' + nid)) {
          return true;
        }
      }
    }

    for (const encField of [obj.id, obj.feedback_id]) {
      if (typeof encField === 'string') {
        const decoded = safeBase64Decode(encField);
        if (decoded) {
          for (const nid of targetIds.numericIds) {
            if (decoded.includes(nid)) return true;
          }
          for (const pfb of targetIds.pfbids) {
            if (decoded.includes(pfb)) return true;
          }
        }
      }
    }
    return false;
  }

  function nodeMatchesTarget(obj, targetIds) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if (Array.isArray(obj.edges) || Array.isArray(obj.nodes)) return false;
    if (targetIds.pfbids.length === 0 && targetIds.numericIds.length === 0) return false;

    if (scalarMatchesTarget(obj, targetIds)) return true;

    const directChildren = [
      obj.video,
      obj.media,
      obj.short_form_video_context && obj.short_form_video_context.video,
      obj.creation_story,
      Array.isArray(obj.attachments) && obj.attachments.length === 1 && obj.attachments[0]
        ? obj.attachments[0].media
        : null
    ];
    for (const child of directChildren) {
      if (child && typeof child === 'object' && !Array.isArray(child) && scalarMatchesTarget(child, targetIds)) {
        return true;
      }
    }
    return false;
  }

  function extractFromEmbeddedJson(targetIds) {
    const scripts = Array.from(document.querySelectorAll('script[type="application/json"]'));
    const candidates = [];
    const matchedMeta = {
      pageName: '',
      caption: '',
      createdAt: '',
      thumbnail: '',
      durationSec: 0,
      videoViews: 0,
      postViews: 0,
      canonicalUrl: ''
    };
    const fallbackMeta = {
      pageName: '',
      caption: '',
      createdAt: '',
      thumbnail: '',
      durationSec: 0,
      videoViews: 0,
      postViews: 0,
      canonicalUrl: ''
    };

    for (const sc of scripts) {
      const text = sc.textContent;
      if (!text || text.length < 40) continue;
      if (
        !text.includes('reaction_count') &&
        !text.includes('top_reactions') &&
        !text.includes('share_count') &&
        !text.includes('video_view_count') &&
        !text.includes('video_view_count_renderer') &&
        !text.includes('video_play_count') &&
        !text.includes('play_count_reduced') &&
        !text.includes('play_count') &&
        !text.includes('i18n_play_count') &&
        !text.includes('display_views') &&
        !text.includes('view_count') &&
        !text.includes('creation_time') &&
        !text.includes('i18n_reaction_count') &&
        !text.includes('unified_reactors') &&
        !text.includes('likers') &&
        !text.includes('total_comment_count')
      ) {
        continue;
      }

      let root;
      try {
        root = JSON.parse(text);
      } catch (e) {
        continue;
      }

      let visited = 0;
      const stack = [{ node: root, depth: 0, inCommentContext: false, matchedTarget: false }];

      while (stack.length > 0 && visited < MAX_JSON_NODES) {
        const current = stack.pop();
        const obj = current.node;
        const depth = current.depth;
        if (!obj || typeof obj !== 'object' || depth > MAX_JSON_DEPTH) continue;
        visited++;

        if (Array.isArray(obj)) {
          for (let i = obj.length - 1; i >= 0; i--) {
            if (obj[i] && typeof obj[i] === 'object') {
              stack.push({
                node: obj[i],
                depth: depth + 1,
                inCommentContext: current.inCommentContext,
                matchedTarget: current.matchedTarget
              });
            }
          }
          continue;
        }

        const isCommentNode =
          current.inCommentContext ||
          obj.__typename === 'Comment' ||
          typeof obj.parent_feedback === 'object' ||
          typeof obj.comment_action_links === 'object';

        const selfMatched = !isCommentNode && nodeMatchesTarget(obj, targetIds);
        const isTarget = !isCommentNode && (current.matchedTarget || selfMatched);

        if (!isCommentNode) {
          const targetMeta = isTarget ? matchedMeta : fallbackMeta;
          if (!targetMeta.canonicalUrl && typeof obj.permalink_url === 'string' && obj.permalink_url.includes('facebook.com')) {
            targetMeta.canonicalUrl = obj.permalink_url;
          }
          if (!targetMeta.createdAt && typeof obj.creation_time === 'number' && obj.creation_time > 1200000000) {
            targetMeta.createdAt = new Date(obj.creation_time * 1000).toISOString();
          }
          if (!targetMeta.pageName && Array.isArray(obj.actors) && obj.actors[0] && obj.actors[0].name) {
            targetMeta.pageName = String(obj.actors[0].name);
          }
          if (!targetMeta.pageName && obj.owner && obj.owner.name) {
            targetMeta.pageName = String(obj.owner.name);
          }
          if (!targetMeta.pageName && obj.short_form_video_context && obj.short_form_video_context.video_owner && obj.short_form_video_context.video_owner.name) {
            targetMeta.pageName = String(obj.short_form_video_context.video_owner.name);
          }
          if (!targetMeta.pageName && obj.to && obj.to.name && obj.to.__typename === 'Group') {
            targetMeta.pageName = String(obj.to.name);
          }
          if (!targetMeta.caption && obj.message && typeof obj.message.text === 'string' && obj.message.text.trim().length > 0) {
            targetMeta.caption = obj.message.text.trim();
          }
          if (!targetMeta.thumbnail && obj.preferred_thumbnail && obj.preferred_thumbnail.image && obj.preferred_thumbnail.image.uri) {
            targetMeta.thumbnail = obj.preferred_thumbnail.image.uri;
          }
          if (!targetMeta.durationSec && typeof obj.playable_duration_in_ms === 'number' && obj.playable_duration_in_ms > 0) {
            targetMeta.durationSec = Math.round(obj.playable_duration_in_ms / 1000);
          }

          const parseViewValue = (val) => {
            if (val == null) return 0;
            if (typeof val === 'object') {
              return parseCompactNumber(val.count ?? val.total_count ?? val.text ?? val.value ?? 0);
            }
            return parseCompactNumber(val);
          };
          const vViewCandidates = [
            obj.video_view_count,
            obj.unified_video_view_count,
            obj.play_count,
            obj.play_count_reduced,
            obj.video_plays_count,
            obj.video_post_view_count,
            obj.video_play_count,
            obj.playCount,
            obj.fb_reel_view_count,
            obj.view_count_reduced,
            obj.video_view_count_reduced,
            obj.i18n_play_count,
            obj.play_count_text,
            obj.total_play_count,
            obj.video_plays,
            obj.display_views,
            obj.video_view_count_renderer && obj.video_view_count_renderer.feedback && obj.video_view_count_renderer.feedback.video_view_count,
            obj.video_view_count_renderer && obj.video_view_count_renderer.feedback && obj.video_view_count_renderer.feedback.play_count
          ];
          if (obj.playable_duration_in_ms || obj.video_id || obj.short_form_video_context || obj.__typename === 'Video') {
            vViewCandidates.push(obj.view_count);
          }
          for (const vc of vViewCandidates) {
            const parsed = parseViewValue(vc);
            if (parsed > targetMeta.videoViews) targetMeta.videoViews = parsed;
          }
          const pViewCandidates = [obj.post_view_count, obj.seen_by_count, obj.impression_count];
          for (const pc of pViewCandidates) {
            const parsed = parseCompactNumber(pc);
            if (parsed > targetMeta.postViews) targetMeta.postViews = parsed;
          }
        }

        const hasReactionCount =
          (obj.reaction_count && typeof obj.reaction_count.count === 'number') ||
          (obj.unified_reactors && typeof obj.unified_reactors.count === 'number') ||
          (obj.likers && typeof obj.likers.count === 'number') ||
          typeof obj.i18n_reaction_count === 'string';
        const hasTopReactions = obj.top_reactions && Array.isArray(obj.top_reactions.edges);
        const hasShareCount =
          (obj.share_count && typeof obj.share_count.count === 'number') ||
          (obj.reshares && typeof obj.reshares.count === 'number') ||
          typeof obj.i18n_share_count === 'string';
        const hasCommentCount =
          typeof obj.total_comment_count === 'number' ||
          typeof obj.i18n_comment_count === 'string' ||
          (obj.comment_rendering_instance &&
            obj.comment_rendering_instance.comments &&
            typeof obj.comment_rendering_instance.comments.total_count === 'number') ||
          (obj.comment_rendering_instance_for_feed_location &&
            obj.comment_rendering_instance_for_feed_location.comments &&
            typeof obj.comment_rendering_instance_for_feed_location.comments.total_count === 'number') ||
          (obj.comment_count && typeof obj.comment_count.total_count === 'number') ||
          (obj.comments && typeof obj.comments.total_count === 'number');

        if (!isCommentNode && (hasReactionCount || hasTopReactions || hasShareCount || hasCommentCount)) {
          let reactions = 0;
          if (obj.reaction_count && typeof obj.reaction_count.count === 'number') {
            reactions = Math.max(reactions, Number(obj.reaction_count.count) || 0);
          }
          if (obj.unified_reactors && typeof obj.unified_reactors.count === 'number') {
            reactions = Math.max(reactions, Number(obj.unified_reactors.count) || 0);
          }
          if (obj.likers && typeof obj.likers.count === 'number') {
            reactions = Math.max(reactions, Number(obj.likers.count) || 0);
          }
          if (reactions === 0 && typeof obj.i18n_reaction_count === 'string') {
            reactions = parseCompactNumber(obj.i18n_reaction_count);
          }

          const breakdown = { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 };
          let sumBreakdown = 0;
          if (hasTopReactions) {
            for (const edge of obj.top_reactions.edges) {
              const cnt =
                typeof edge?.reaction_count === 'number'
                  ? edge.reaction_count
                  : parseCompactNumber(edge?.i18n_reaction_count);
              sumBreakdown += cnt;
              const node = edge && edge.node ? edge.node : {};
              const rType =
                node.reaction_type ||
                node.localized_name ||
                node.id ||
                (node.key != null ? String(node.key) : '');
              const key = mapReactionKey(rType);
              if (key) breakdown[key] += cnt;
            }
            if (sumBreakdown > reactions) reactions = sumBreakdown;
          }

          let comments = 0;
          if (typeof obj.total_comment_count === 'number') {
            comments = Math.max(comments, obj.total_comment_count);
          }
          if (
            obj.comment_rendering_instance &&
            obj.comment_rendering_instance.comments &&
            typeof obj.comment_rendering_instance.comments.total_count === 'number'
          ) {
            comments = Math.max(comments, obj.comment_rendering_instance.comments.total_count);
          }
          if (
            obj.comment_rendering_instance_for_feed_location &&
            obj.comment_rendering_instance_for_feed_location.comments &&
            typeof obj.comment_rendering_instance_for_feed_location.comments.total_count === 'number'
          ) {
            comments = Math.max(comments, obj.comment_rendering_instance_for_feed_location.comments.total_count);
          }
          if (obj.comment_count && typeof obj.comment_count.total_count === 'number') {
            comments = Math.max(comments, obj.comment_count.total_count);
          }
          if (obj.comments && typeof obj.comments.total_count === 'number') {
            comments = Math.max(comments, obj.comments.total_count);
          }
          if (comments === 0 && typeof obj.i18n_comment_count === 'string') {
            comments = parseCompactNumber(obj.i18n_comment_count);
          }

          let shares = 0;
          if (obj.share_count && typeof obj.share_count.count === 'number') {
            shares = Math.max(shares, Number(obj.share_count.count) || 0);
          }
          if (obj.reshares && typeof obj.reshares.count === 'number') {
            shares = Math.max(shares, Number(obj.reshares.count) || 0);
          }
          if (shares === 0 && typeof obj.i18n_share_count === 'string') {
            shares = parseCompactNumber(obj.i18n_share_count);
          }

          let score = isTarget ? 1000 : 0;
          if (hasReactionCount) score += 4;
          if (hasTopReactions) score += 3;
          if (hasShareCount) score += 3;
          if (hasCommentCount) score += 3;
          if (obj.associated_video || obj.video_view_count || obj.owning_profile) score += 2;
          if (reactions + comments + shares > 0) score += 2;

          candidates.push({
            score,
            matchedTarget: isTarget,
            reactions,
            breakdown,
            comments,
            shares,
            total: reactions + comments + shares
          });
        }

        const keys = Object.keys(obj);
        for (let i = keys.length - 1; i >= 0; i--) {
          const k = keys[i];
          const val = obj[k];
          if (val && typeof val === 'object') {
            const nextCommentFlag =
              isCommentNode ||
              k === 'comments' ||
              k === 'display_comments' ||
              k === 'comment_list_renderer' ||
              k === 'top_level_comments' ||
              k === 'comment_edges' ||
              k === 'feedback_comments';
            stack.push({
              node: val,
              depth: depth + 1,
              inCommentContext: nextCommentFlag,
              matchedTarget: isTarget
            });
          }
        }
      }
    }

    const matchedCandidates = candidates.filter((c) => c.matchedTarget);
    let best;
    if (matchedCandidates.length > 0) {
      const mergedBreakdown = { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 };
      let maxReact = 0;
      let maxCmt = 0;
      let maxShare = 0;
      for (const c of matchedCandidates) {
        if (c.reactions > maxReact) maxReact = c.reactions;
        if (c.comments > maxCmt) maxCmt = c.comments;
        if (c.shares > maxShare) maxShare = c.shares;
        for (const k of Object.keys(mergedBreakdown)) {
          if (c.breakdown[k] > mergedBreakdown[k]) mergedBreakdown[k] = c.breakdown[k];
        }
      }
      const sumB = Object.values(mergedBreakdown).reduce((a, b) => a + b, 0);
      if (sumB > maxReact) maxReact = sumB;
      best = {
        matchedTarget: true,
        reactions: maxReact,
        breakdown: mergedBreakdown,
        comments: maxCmt,
        shares: maxShare
      };
    } else {
      candidates.sort((a, b) => b.score - a.score || b.total - a.total);
      best = candidates[0] || {
        matchedTarget: false,
        reactions: 0,
        breakdown: { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 },
        comments: 0,
        shares: 0
      };
    }

    const useMatchedMeta = matchedCandidates.length > 0;
    const metaInfo = useMatchedMeta
      ? {
          pageName: matchedMeta.pageName || fallbackMeta.pageName,
          caption: matchedMeta.caption || fallbackMeta.caption,
          createdAt: matchedMeta.createdAt || fallbackMeta.createdAt,
          thumbnail: matchedMeta.thumbnail || fallbackMeta.thumbnail,
          durationSec: matchedMeta.durationSec || fallbackMeta.durationSec,
          videoViews: matchedMeta.videoViews,
          postViews: matchedMeta.postViews,
          canonicalUrl: matchedMeta.canonicalUrl || fallbackMeta.canonicalUrl
        }
      : {
          pageName: matchedMeta.pageName || fallbackMeta.pageName,
          caption: matchedMeta.caption || fallbackMeta.caption,
          createdAt: matchedMeta.createdAt || fallbackMeta.createdAt,
          thumbnail: matchedMeta.thumbnail || fallbackMeta.thumbnail,
          durationSec: matchedMeta.durationSec || fallbackMeta.durationSec,
          videoViews: matchedMeta.videoViews || fallbackMeta.videoViews,
          postViews: matchedMeta.postViews || fallbackMeta.postViews,
          canonicalUrl: matchedMeta.canonicalUrl || fallbackMeta.canonicalUrl
        };

    return {
      best,
      metaInfo,
      isTargetMatched: matchedCandidates.length > 0,
      matchedFragmentCount: matchedCandidates.length,
      candidateCount: candidates.length
    };
  }

  function isLoginDialog(dialogEl) {
    if (!dialogEl) return false;
    if (dialogEl.querySelector('form[action*="login"], input[name="email"], input[name="pass"]')) {
      return true;
    }
    return false;
  }

  function isCommentArticle(el) {
    const aria = (el.getAttribute && el.getAttribute('aria-label')) || '';
    return /^(bình luận của|comment by|reply by|phản hồi của)/i.test(aria.trim());
  }

  function isExcludedNode(el, targetArticle) {
    if (!el || el === targetArticle) return false;
    if (el.closest('aside, [role="complementary"]')) return true;
    const dlg = el.closest('[role="dialog"]');
    if (dlg && isLoginDialog(dlg)) return true;

    if (targetArticle && targetArticle.getAttribute('role') === 'article') {
      const closestArt = el.closest('[role="article"]');
      if (closestArt && closestArt !== targetArticle) return true;
    } else {
      let cur = el;
      while (cur && cur !== document.body) {
        if (cur.getAttribute && cur.getAttribute('role') === 'article' && isCommentArticle(cur)) {
          return true;
        }
        cur = cur.parentElement;
      }
    }

    let cur = el;
    while (cur && cur !== targetArticle && cur !== document.body) {
      if (isCommentArticle(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function findTargetContainer() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    for (const dlg of dialogs) {
      if (isLoginDialog(dlg)) continue;
      if (dlg.querySelector('[role="toolbar"][aria-label*="reacted" i], [role="toolbar"][aria-label*="cảm xúc" i], video')) {
        const innerArt = dlg.querySelector('[role="article"]');
        return innerArt && !isCommentArticle(innerArt) ? innerArt : dlg;
      }
    }

    const main = document.querySelector('[role="main"]');
    const rootScope = main || document.body;
    if (!rootScope) return document.body;

    const articles = Array.from(rootScope.querySelectorAll('[role="article"]'));
    for (const art of articles) {
      if (art.closest('aside, [role="complementary"]')) continue;
      if (isCommentArticle(art)) continue;
      const parentArt = art.parentElement ? art.parentElement.closest('[role="article"]') : null;
      if (parentArt) continue;
      return art;
    }

    return rootScope;
  }

  function findFirstNonExcluded(container, selector, targetArticle) {
    if (!container) return null;
    const els = container.querySelectorAll(selector);
    for (const el of els) {
      if (!isExcludedNode(el, targetArticle)) return el;
    }
    return null;
  }

  function isRightSideIconCountBtn(btn, toolbar, reactWrap, targetContainer) {
    if (!btn || isExcludedNode(btn, targetContainer)) return false;
    if (toolbar && toolbar.contains(btn)) return false;
    if (reactWrap && reactWrap.contains(btn)) return false;
    if (toolbar && typeof toolbar.compareDocumentPosition === 'function') {
      const pos = toolbar.compareDocumentPosition(btn);
      if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) === 0) return false;
    }
    const aria = (btn.getAttribute('aria-label') || '').trim();
    if (/(reacted|cảm xúc|thích|like|love|haha|wow|sad|angry)/i.test(aria)) return false;
    const txt = (btn.textContent || '').trim();
    return /^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?$/iu.test(txt) && !!btn.querySelector('i, svg, img');
  }

  function extractTotalNearToolbar(toolbar, targetContainer) {
    if (!toolbar) return 0;
    let maxTotal = 0;

    let wrapper = toolbar.parentElement;
    for (let depth = 0; depth < 4 && wrapper && wrapper !== targetContainer; depth++) {
      const wrapperText = (wrapper.innerText || wrapper.textContent || '').trim();
      if (/(bình luận|comments?|chia sẻ|shares?)/i.test(wrapperText) && depth > 0) {
        break;
      }
      if (depth > 0) {
        const rightIconBtns = Array.from(wrapper.querySelectorAll('[role="button"]')).filter((b) =>
          isRightSideIconCountBtn(b, toolbar, null, targetContainer)
        );
        if (rightIconBtns.length > 0) break;
      }

      const nodes = wrapper.querySelectorAll('span, div, a');
      for (const node of nodes) {
        if (node === toolbar || toolbar.contains(node)) continue;
        if (node.children.length > 2) continue;
        if (isExcludedNode(node, targetContainer)) continue;
        const parentBtn = node.closest('[role="button"]');
        if (parentBtn && parentBtn.querySelector('i, svg')) continue;
        if (toolbar && typeof toolbar.compareDocumentPosition === 'function') {
          const btnCheck = parentBtn || node;
          if (btnCheck.getAttribute && btnCheck.getAttribute('role') === 'button') {
            const pTxt = (btnCheck.textContent || '').trim();
            if (/^\d/.test(pTxt) && btnCheck.querySelector('i, svg')) continue;
          }
        }

        const txt = (node.textContent || '').trim();
        if (!txt || txt.length > 60) continue;
        if (/(bình luận|comments?|chia sẻ|shares?)/i.test(txt)) continue;

        const ppl = parsePeopleSummary(txt);
        if (ppl > maxTotal) maxTotal = ppl;

        if (/^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?$/iu.test(txt)) {
          const val = parseCompactNumber(txt);
          if (val > maxTotal) maxTotal = val;
        }

        const aria = (node.getAttribute('aria-label') || '').trim();
        if (aria) {
          const ariaPpl = parsePeopleSummary(aria);
          if (ariaPpl > maxTotal) maxTotal = ariaPpl;
          if (/(tất cả cảm xúc|cảm xúc|reactions?|likes?|lượt thích)/i.test(aria) && /\d/.test(aria)) {
            const val = parseCompactNumber(aria);
            if (val > maxTotal) maxTotal = val;
          }
        }
      }
      wrapper = wrapper.parentElement;
    }

    return maxTotal;
  }

  function extractButtonMetricCount(btn) {
    if (!btn) return 0;
    const label = (btn.getAttribute('aria-label') || '').trim();
    if (/\d/.test(label)) {
      const v = parseCompactNumber(label);
      if (v > 0) return v;
    }

    let cur = btn.parentElement;
    for (let depth = 0; depth < 5 && cur && cur !== document.body; depth++) {
      const otherBtns = Array.from(cur.querySelectorAll('[role="button"][aria-label]')).filter((b) => b !== btn);
      if (otherBtns.length > 0) break;

      const textEls = cur.querySelectorAll('span, div');
      for (const el of textEls) {
        if (el === btn || btn.contains(el)) continue;
        if (el.children.length > 2) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 30) continue;
        if (/^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?$/iu.test(txt)) {
          const val = parseCompactNumber(txt);
          if (val > 0) return val;
        }
      }
      cur = cur.parentElement;
    }
    return 0;
  }

  function classifyReelActionButton(label) {
    const l = String(label || '').trim();
    if (!l) return null;
    if (/^(?:comment|bình luận)(?:\b|,|$)/i.test(l) || /(?:comments?|bình luận)(?![\p{L}])/iu.test(l)) {
      return 'comment';
    }
    if (/^(?:share|chia sẻ)(?:\b|,|$)/i.test(l) || /(?:shares?|lượt chia sẻ)(?![\p{L}])/iu.test(l)) {
      return 'share';
    }
    if (/^(?:like|unlike|thích|bỏ thích|bày tỏ cảm xúc)(?:\b|,|$)/i.test(l) || /(?:reactions?|cảm xúc)(?![\p{L}])/iu.test(l)) {
      return 'like';
    }
    return null;
  }

  function extractActiveReelFromDom(targetIds, metaMetrics) {
    const main = document.querySelector('[role="main"]') || document.body;
    let activeVideoWrap = null;
    let activeVideoId = '';

    for (const nid of targetIds.numericIds) {
      const found = main ? main.querySelector(`[data-video-id="${nid}"]`) : null;
      if (found) {
        activeVideoWrap = found;
        activeVideoId = nid;
        break;
      }
    }

    if (!activeVideoWrap && main) {
      const candidates = Array.from(main.querySelectorAll('[data-video-id], video'));
      let bestDist = Infinity;
      const vh = window.innerHeight || 800;
      const vCenter = vh / 2;

      for (const el of candidates) {
        if (el.closest('[aria-hidden="true"]')) continue;
        const dlg = el.closest('[role="dialog"]');
        if (dlg && isLoginDialog(dlg)) continue;
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!rect || rect.width <= 0 || rect.height <= 0) continue;
        const center = rect.top + rect.height / 2;
        const dist = Math.abs(center - vCenter);
        if (dist < bestDist) {
          bestDist = dist;
          activeVideoWrap = el;
          activeVideoId = el.getAttribute('data-video-id') || '';
        }
      }
    }

    if (!activeVideoWrap) return null;

    let durationSec = 0;
    const lenAttr = activeVideoWrap.getAttribute('data-video-length');
    if (lenAttr) {
      const parsedLen = parseFloat(lenAttr);
      if (Number.isFinite(parsedLen) && parsedLen > 0) durationSec = Math.round(parsedLen);
    }

    let cardContainer = activeVideoWrap;
    let cur = activeVideoWrap.parentElement;
    for (let depth = 0; depth < 14 && cur && cur !== document.body; depth++) {
      const videoIdNodes = Array.from(cur.querySelectorAll('[data-video-id]'))
        .map((n) => n.getAttribute('data-video-id'))
        .filter((v) => v && v.trim() !== '');
      const distinctIds = Array.from(new Set(videoIdNodes));
      if (activeVideoId && distinctIds.some((id) => id !== activeVideoId)) {
        break;
      }
      if (!activeVideoId && distinctIds.length > 1) {
        break;
      }

      const btns = Array.from(cur.querySelectorAll('[role="button"][aria-label]'));
      let hasLike = false, hasCmt = false, hasShare = false;
      for (const b of btns) {
        if (isExcludedNode(b, cur)) continue;
        const kind = classifyReelActionButton(b.getAttribute('aria-label'));
        if (kind === 'like') hasLike = true;
        if (kind === 'comment') hasCmt = true;
        if (kind === 'share') hasShare = true;
      }
      cardContainer = cur;
      if ((hasLike && hasCmt) || (hasLike && hasShare) || (hasCmt && hasShare)) {
        break;
      }
      cur = cur.parentElement;
    }

    let reactions = 0;
    let comments = 0;
    let shares = 0;
    let seenLike = false, seenCmt = false, seenShare = false;

    const actionBtns = Array.from(cardContainer.querySelectorAll('[role="button"][aria-label]'));
    for (const btn of actionBtns) {
      if (isExcludedNode(btn, cardContainer)) continue;
      const kind = classifyReelActionButton(btn.getAttribute('aria-label'));
      if (!kind) continue;

      const count = extractButtonMetricCount(btn);
      if (kind === 'like' && !seenLike) {
        seenLike = true;
        reactions = count;
      } else if (kind === 'comment' && !seenCmt) {
        seenCmt = true;
        comments = count;
      } else if (kind === 'share' && !seenShare) {
        seenShare = true;
        shares = count;
      }
    }

    let pageName = '';
    const headingEl = findFirstNonExcluded(
      cardContainer,
      'h2 [role="button"], h2 a, h3 a, strong a, h4 a',
      cardContainer
    );
    if (headingEl && headingEl.textContent) {
      pageName = headingEl.textContent.trim();
    }
    if (!pageName) pageName = metaMetrics.metaPageName || '';

    let caption = getMetaContent('og:description') || getMetaContent('description') || '';
    const thumbnail = getMetaContent('og:image') || '';
    const canonicalUrl = getMetaContent('og:url') || location.href;

    const breakdown = { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 };
    const toolbar = findFirstNonExcluded(
      cardContainer,
      '[role="toolbar"][aria-label*="reacted" i], [role="toolbar"][aria-label*="cảm xúc" i]',
      cardContainer
    );
    if (toolbar) {
      for (const btn of toolbar.querySelectorAll('[aria-label]')) {
        const label = (btn.getAttribute('aria-label') || '').trim();
        const rKey = mapReactionKey(label);
        if (rKey && /\d/.test(label)) {
          const val = parseCompactNumber(label);
          if (val > breakdown[rKey]) breakdown[rKey] = val;
        }
      }
      const bSum = Object.values(breakdown).reduce((a, b) => a + b, 0);
      if (bSum > reactions) reactions = bSum;
    }

    return {
      activeReelId: activeVideoId || (targetIds.numericIds[0] || ''),
      durationSec,
      pageName,
      caption,
      thumbnail,
      canonicalUrl,
      reactions,
      breakdown,
      comments,
      shares,
      viewVideo: metaMetrics.views || 0,
      viewPost: 0
    };
  }

  function extractFromSemanticDom(postType, targetIds, metaMetrics, precomputedContainer) {
    if (postType === 'reels' || document.querySelector('[data-pagelet="Reels"]')) {
      const reelRes = extractActiveReelFromDom(targetIds, metaMetrics);
      if (reelRes && (reelRes.reactions > 0 || reelRes.comments > 0 || reelRes.shares > 0 || reelRes.viewVideo > 0)) {
        return reelRes;
      }
    }

    const targetContainer = precomputedContainer || findTargetContainer();
    const ogUrlVal = getMetaContent('og:url');
    const isGroupPage = /\/groups\//i.test(location.href || '') || /\/groups\//i.test(ogUrlVal);
    const cleanGroupTitle = (s) =>
      String(s || '')
        .replace(/\n+(?:Join|Tham gia|Joined|Đã tham gia)\b.*$/is, '')
        .replace(/\s*\|\s*Facebook$/i, '')
        .trim();

    let pageName = '';
    if (isGroupPage) {
      const h1Group = document.querySelector('[role="main"] h1 a, [role="main"] h1');
      if (h1Group && h1Group.textContent && h1Group.textContent.trim()) {
        pageName = cleanGroupTitle(h1Group.textContent);
      }
      if (!pageName) {
        const h2Group = findFirstNonExcluded(targetContainer, 'h2 a, h2', targetContainer);
        if (h2Group && h2Group.textContent) {
          pageName = cleanGroupTitle(h2Group.textContent);
        }
      }
      if (!pageName) pageName = cleanGroupTitle(metaMetrics.metaPageName);
    } else {
      const headingLink = findFirstNonExcluded(
        targetContainer,
        'h2 a, h3 a, strong a, h4 a',
        targetContainer
      );
      if (headingLink && headingLink.textContent) {
        pageName = headingLink.textContent.trim();
      }
      if (!pageName) {
        pageName = metaMetrics.metaPageName || '';
      }
    }

    let domMessage = '';
    if (targetContainer) {
      const msgNode = findFirstNonExcluded(
        targetContainer,
        '[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]',
        targetContainer
      );
      if (msgNode && (msgNode.innerText || msgNode.textContent)) {
        domMessage = (msgNode.innerText || msgNode.textContent).trim();
      }
      if (!domMessage && isGroupPage) {
        const bodyCandidates = Array.from(targetContainer.querySelectorAll('div[dir="auto"][style*="text-align"]'));
        for (const bc of bodyCandidates) {
          if (isExcludedNode(bc, targetContainer)) continue;
          const t = (bc.innerText || bc.textContent || '').trim();
          if (!t || t.length < 4 || /Titles are generated by AI from Meta/i.test(t)) continue;
          domMessage = t;
          break;
        }
      }
    }
    const isMultiPermalinks = /multi_permalinks=/i.test(location.href || '');
    let caption = isGroupPage
      ? (domMessage || (!isMultiPermalinks ? getMetaContent('og:description') : '') || '')
      : (getMetaContent('og:description') || domMessage || '');

    const thumbnail = getMetaContent('og:image') || '';
    const canonicalUrl = getMetaContent('og:url') || location.href;

    let reactions = 0;
    let comments = 0;
    let shares = 0;
    let views = 0;
    const breakdown = { like: 0, love: 0, care: 0, haha: 0, wow: 0, sad: 0, angry: 0 };

    if (targetContainer) {
      const toolbar = findFirstNonExcluded(
        targetContainer,
        '[role="toolbar"][aria-label*="reacted" i], [role="toolbar"][aria-label*="cảm xúc" i]',
        targetContainer
      );

      let reactRow = null;
      if (toolbar) {
        const btns = toolbar.querySelectorAll('[aria-label]');
        for (const btn of btns) {
          const label = (btn.getAttribute('aria-label') || '').trim();
          const rKey = mapReactionKey(label);
          if (rKey && /\d/.test(label)) {
            const val = parseCompactNumber(label);
            if (val > breakdown[rKey]) breakdown[rKey] = val;
          }
        }
        const nearTotal = extractTotalNearToolbar(toolbar, targetContainer);
        if (nearTotal > reactions) reactions = nearTotal;
        reactRow = toolbar.parentElement;
      }

      // Climb from toolbar to the smallest ancestor that contains both comments and shares (without entering nested articles)
      let ufiScope = targetContainer;
      let summaryRow = null;
      let bestIconSummaryRow = null;
      let bestIconCount = 0;
      if (toolbar) {
        let cur = toolbar.parentElement;
        let firstStatsAncestor = null;
        for (let depth = 0; depth < 7 && cur && cur !== targetContainer; depth++) {
          if (cur.querySelector('[role="article"]')) break;
          const t = cur.innerText || cur.textContent || '';
          const hasCmt = /(bình luận|comments?)/i.test(t);
          const hasShare = /(lượt chia sẻ|chia sẻ|shares?)/i.test(t);
          const isActionBar =
            /(?:^|\n)\s*(?:Like|Thích)\s*(?:\n|$)/i.test(t) &&
            /(?:^|\n)\s*(?:Comment|Bình luận)\s*(?:\n|$)/i.test(t);
          if (isActionBar) break;

          if (!firstStatsAncestor && (hasCmt || hasShare)) {
            firstStatsAncestor = cur;
          }
          if (hasCmt && hasShare) {
            summaryRow = cur;
            ufiScope = cur;
            break;
          }
          const rightBtns = Array.from(cur.querySelectorAll('[role="button"]')).filter((b) =>
            isRightSideIconCountBtn(b, toolbar, reactRow, targetContainer)
          );
          if (rightBtns.length > bestIconCount) {
            bestIconCount = rightBtns.length;
            bestIconSummaryRow = cur;
          }
          if (bestIconCount >= 2) {
            summaryRow = bestIconSummaryRow;
            ufiScope = cur;
            break;
          }
          cur = cur.parentElement;
        }
        if (ufiScope === targetContainer && (firstStatsAncestor || bestIconSummaryRow)) {
          ufiScope = firstStatsAncestor || bestIconSummaryRow;
        }
        if (!summaryRow && bestIconSummaryRow) summaryRow = bestIconSummaryRow;
      }

      const ariaNodes = ufiScope.querySelectorAll('[aria-label]');
      for (const el of ariaNodes) {
        if (isExcludedNode(el, targetContainer)) continue;
        const label = (el.getAttribute('aria-label') || '').trim();
        if (!label) continue;

        if (!toolbar) {
          const rKey = mapReactionKey(label);
          if (rKey && /\d/.test(label)) {
            const val = parseCompactNumber(label);
            if (val > breakdown[rKey]) breakdown[rKey] = val;
          }
        }

        if (/(tất cả cảm xúc|cảm xúc|reactions?|likes?|lượt thích)/i.test(label) && /\d/.test(label)) {
          const val = parseCompactNumber(label);
          if (val > reactions) reactions = val;
        }
        if (/(\d.*(bình luận|comments?)(?![\p{L}]))/iu.test(label)) {
          const val = parseCompactNumber(label);
          if (val > comments) comments = val;
        }
        if (/(\d.*(lượt chia sẻ|chia sẻ|shares?)(?![\p{L}]))/iu.test(label)) {
          const val = parseCompactNumber(label);
          if (val > shares) shares = val;
        }
        if (/(\d.*(lượt xem|lượt phát|views?|plays?)(?![\p{L}]))/iu.test(label)) {
          const val = parseCompactNumber(label);
          if (val > views) views = val;
        }
      }

      const textEls = ufiScope.querySelectorAll('span, a, div[role="button"]');
      for (const el of textEls) {
        if (el.children.length > 2) continue;
        if (isExcludedNode(el, targetContainer)) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 60 || !/\d/.test(txt)) continue;

        if (/^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?\s+(?:bình luận|comments?)$/iu.test(txt)) {
          const val = parseCompactNumber(txt);
          if (val > comments) comments = val;
        } else if (/^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?\s+(?:lượt chia sẻ|chia sẻ|shares?)$/iu.test(txt)) {
          const val = parseCompactNumber(txt);
          if (val > shares) shares = val;
        } else if (/^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?\s+(?:lượt xem|lượt phát|views?|plays?)$/iu.test(txt)) {
          const val = parseCompactNumber(txt);
          if (val > views) views = val;
        } else if (/^[\d.,]+\s*(?:nghìn|nghin|triệu|trieu|tỷ|ty|tr|k|m|b|n)?\s+(?:cảm xúc|lượt thích|reactions?|likes?)$/iu.test(txt)) {
          const val = parseCompactNumber(txt);
          if (val > reactions) reactions = val;
        }
      }

      // Logged-in / Group Icon-Only fallback inside UFI summaryRow (e.g. "341 [💬]" and "68 [↪]")
      const iconContainer = bestIconSummaryRow || summaryRow;
      if ((comments === 0 || shares === 0) && iconContainer && toolbar) {
        const iconBtns = Array.from(iconContainer.querySelectorAll('[role="button"]')).filter((b) =>
          isRightSideIconCountBtn(b, toolbar, reactRow, targetContainer)
        );
        if (iconBtns.length >= 2) {
          const v0 = parseCompactNumber(iconBtns[0].textContent);
          const v1 = parseCompactNumber(iconBtns[1].textContent);
          if (comments === 0 && v0 > 0) comments = v0;
          if (shares === 0 && v1 > 0) shares = v1;
        } else if (iconBtns.length === 1) {
          const aria = (iconBtns[0].getAttribute('aria-label') || '').trim();
          const v0 = parseCompactNumber(iconBtns[0].textContent);
          if (/(chia sẻ|share)/i.test(aria)) {
            if (shares === 0 && v0 > 0) shares = v0;
          } else if (comments === 0 && v0 > 0) {
            comments = v0;
          }
        }
      }

      const breakdownSum = Object.values(breakdown).reduce((a, b) => a + b, 0);
      if (breakdownSum > reactions) reactions = breakdownSum;
    }

    const isVid = postType === 'video' || postType === 'reels';
    const finalViews = views || (isVid ? metaMetrics.views : 0);

    return {
      activeReelId: '',
      durationSec: 0,
      pageName,
      caption,
      thumbnail,
      canonicalUrl,
      reactions,
      breakdown,
      comments,
      shares,
      viewVideo: isVid ? finalViews : 0,
      viewPost: !isVid ? views : 0
    };
  }

  try {
    const blocker = checkBlockers();
    if (blocker) {
      return {
        ok: false,
        errorCode: blocker.errorCode,
        errorMessage: blocker.errorMessage
      };
    }

    const targetIds = getTargetIdentifiers();
    const metaMetrics = extractMetaMetrics();
    const tier1 = extractFromEmbeddedJson(targetIds);
    const targetContainer = findTargetContainer();
    const postType = detectPostType(location.href, targetContainer, tier1.isTargetMatched ? tier1.metaInfo : null);
    const hasVideoEl = detectMediaInTarget(targetContainer).hasVideo;
    const tier2 = extractFromSemanticDom(postType, targetIds, metaMetrics, targetContainer);

    const tier2HasMetrics =
      (tier2.reactions || 0) + (tier2.comments || 0) + (tier2.shares || 0) + (tier2.viewVideo || 0) + (tier2.viewPost || 0) > 0;
    const preferTier1 = tier1.isTargetMatched;
    const allowUnmatchedTier1Fallback = !preferTier1 && !tier2HasMetrics;

    const reactionBreakdown = {};
    const keys = ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry'];
    for (const k of keys) {
      const t1 = tier1.best.breakdown[k] || 0;
      const t2 = tier2.breakdown[k] || 0;
      if (preferTier1) reactionBreakdown[k] = Math.max(t1, t2);
      else if (allowUnmatchedTier1Fallback) reactionBreakdown[k] = t2 || t1 || 0;
      else reactionBreakdown[k] = t2;
    }
    const breakdownSum = Object.values(reactionBreakdown).reduce((a, b) => a + b, 0);

    let reactions = 0;
    if (preferTier1) {
      const t1r = tier1.best.reactions || 0;
      const t2r = tier2.reactions || 0;
      reactions = t1r > 0 && !(t2r > 0 && t1r < t2r * 0.85) ? t1r : (t2r || t1r);
    } else if (allowUnmatchedTier1Fallback) {
      reactions = tier2.reactions || tier1.best.reactions || 0;
    } else {
      reactions = tier2.reactions || 0;
    }
    if (breakdownSum > reactions) reactions = breakdownSum;

    const reconcileCount = (t1, t2) => {
      if (preferTier1) return Math.max(t1 || 0, t2 || 0);
      if (allowUnmatchedTier1Fallback) return t2 || t1 || 0;
      return t2 || 0;
    };

    const comments = reconcileCount(tier1.best.comments, tier2.comments);
    const shares = reconcileCount(tier1.best.shares, tier2.shares);
    let viewVideo = reconcileCount(tier1.metaInfo.videoViews, tier2.viewVideo);
    if (viewVideo === 0 && (postType === 'reels' || postType === 'video') && metaMetrics.views > 0) {
      viewVideo = metaMetrics.views;
    }
    const viewPost = reconcileCount(tier1.metaInfo.postViews, tier2.viewPost);

    const pageName =
      (preferTier1
        ? (tier1.metaInfo.pageName || tier2.pageName)
        : (tier2.pageName || metaMetrics.metaPageName || (allowUnmatchedTier1Fallback ? tier1.metaInfo.pageName : ''))) ||
      'Facebook Page/User';
    const caption =
      (preferTier1 ? (tier1.metaInfo.caption || tier2.caption) : (tier2.caption || (allowUnmatchedTier1Fallback ? tier1.metaInfo.caption : ''))) || '';
    const thumbnail = tier1.metaInfo.thumbnail || tier2.thumbnail || '';
    const canonicalUrl = tier1.metaInfo.canonicalUrl || tier2.canonicalUrl || location.href;
    const createdAt = preferTier1 || allowUnmatchedTier1Fallback ? (tier1.metaInfo.createdAt || '') : '';
    const durationSec = (preferTier1 ? tier1.metaInfo.durationSec : 0) || tier2.durationSec || 0;

    return {
      ok: true,
      data: {
        url: location.href,
        canonicalUrl,
        postType,
        pageName,
        caption,
        createdAt,
        thumbnail,
        durationSec,
        reactions,
        reactionBreakdown,
        comments,
        shares,
        viewPost,
        viewVideo,
        source: 'extension'
      },
      debug: {
        tierUsed: preferTier1 ? 'Tier1-JSON' : (tier2HasMetrics ? 'Tier2-DOM' : 'Tier1-Fallback'),
        tier1Matched: tier1.isTargetMatched,
        matchedFragments: tier1.matchedFragmentCount,
        activeReelId: tier2.activeReelId || '',
        metaViews: metaMetrics.views,
        targetIds,
        tier1Metrics: {
          reactions: tier1.best.reactions,
          comments: tier1.best.comments,
          shares: tier1.best.shares
        },
        tier2Metrics: {
          reactions: tier2.reactions,
          comments: tier2.comments,
          shares: tier2.shares,
          viewVideo: tier2.viewVideo
        },
        jsonCandidates: tier1.candidateCount,
        hasVideoEl
      }
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'SCRAPE_EXCEPTION',
      errorMessage: err && err.message ? err.message : 'Lỗi đọc dữ liệu từ DOM Facebook.'
    };
  }
})();
