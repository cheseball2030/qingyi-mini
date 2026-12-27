(() => {
  'use strict';
  if (globalThis.QYPage) return;

  const TEXT_BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,dt,dd,td,th,[role="heading"],[role="paragraph"]';
  const BLOCK = TEXT_BLOCK + ',div,section,main,article';
  const TWEET = '[data-testid="tweetText"]';
  const POST = '[data-testid="tweet"]' +
    (/(^|\.)(x|twitter)\.com$/i.test(globalThis.location?.hostname) ? ',article[role="article"]' : '');
  const POST_BODY = TWEET + ',[data-testid="twitterArticleRichTextView"],[data-testid="twitterArticleReadView"]';
  const MEDIA = [
    '.html5-video-player', '.ytp-caption-window-container', '.ytp-caption-segment', '.caption-window',
    '.bpx-player-subtitle-wrap', '.vjs-text-track-display', '.plyr__captions'
  ].join(',');
  const SKIP = [
    '[data-testid="User-Name" i]', '[data-testid="UserName" i]', '[data-testid="UserCell" i]',
    '[data-qy-ui]', '[translate="no" i]', '.notranslate', '[hidden]', '[inert]', '[aria-hidden="true" i]',
    '.sr-only', '.visually-hidden', '.screen-reader-text', '.screen-reader-only', '.visuallyhidden',
    'script', 'style', 'noscript', 'template', 'pre', 'code', 'samp', 'kbd', 'var', 'math', 'svg', 'canvas',
    'form', 'input', 'label', 'textarea', 'select', 'button', '[contenteditable]:not([contenteditable="false"])',
    'nav', 'menu', 'footer', 'dialog', 'iframe', 'object', 'video', 'audio', 'time', 'rt', 'rp',
    '[role="navigation"]', '[role="toolbar"]', '[role="menu"]', '[role="menuitem"]', '[role="tablist"]',
    '[role="button"]', '[role="textbox"]', '[role="combobox"]', '[role="listbox"]', '[role="search"]',
    '[role="switch"]', '[role="slider"]', '[role="tooltip"]', '[role="dialog"]', '[role="status"]',
    '[role="progressbar"]', '[role="contentinfo"]', '[role="alert"]', '[role="banner"]', MEDIA
  ].join(',');
  const COLORS = {
    line: 'border-inline-start: 3px solid color-mix(in srgb, #90be66 83%, currentColor); padding-inline-start: .72em;',
    tint: 'background: rgb(157 210 106 / .18); border-radius: .6em; padding: .45em .72em;',
    plain: ''
  };

  // A post header is a fixed-height row. Only mount translations inside the
  // body, even when a virtualized post has no named author or time container.
  function excluded(el) {
    return el.closest(SKIP) || (el.closest(POST) && !el.closest(POST_BODY));
  }

  // Use a positive layout test. Skipped text (e.g. a Chinese paragraph,
  // account name or code) must never turn into a billable page request.
  function blank(el) {
    if (!el.matches('html,body,main,section,article,div,aside,ul,ol') ||
        el.closest(SKIP + ',' + TEXT_BLOCK + ',' + POST_BODY + ',a,[role="link"],[onclick],[draggable="true"],[role="checkbox"]') ||
        el.isContentEditable || !getSelection()?.isCollapsed || getComputedStyle(el).cursor==='pointer') return false;
    for (const child of el.childNodes) {
      if (child.nodeType===Node.TEXT_NODE && child.data.trim()) return false;
      if (child.nodeType===Node.ELEMENT_NODE && child.matches('span,b,i,strong,em,small,mark,abbr') && child.textContent.trim()) return false;
    }
    return true;
  }

  function visible(el, inline = false) {
    const style = getComputedStyle(el);
    if (style.visibility !== 'visible' || style.opacity === '0' || style.contentVisibility === 'hidden') return false;
    if (inline && style.display === 'contents') return true;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) return false;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)') return false;
    const box = el.getBoundingClientRect();
    if ((style.position === 'absolute' || style.position === 'fixed') && (box.bottom <= 0 || box.top >= innerHeight)) return false;
    return box.width > 1 && box.height > 1 && box.right > 0 && box.left < innerWidth;
  }

  const base = tag => tag?.toLowerCase().split(/[-_]/)[0];
  function scriptOf(lang) {
    try { return new Intl.Locale(lang).maximize().script; } catch { return ''; }
  }
  function hasScript(text, script) {
    // Intl also uses combined scripts like Hans, Jpan and Kore, which are
    // not valid Unicode Script property values.
    try { return new RegExp('\\p{Script=' + script + '}', 'u').test(text); }
    catch { return false; }
  }

  // The interface language often describes only the page chrome. Prefer the
  // writing system of each paragraph, retaining a local language tag if useful.
  // null skips the paragraph, undefined lets the translator detect the language.
  function hintFor(text, declared, source, target) {
    const lang = base(declared);
    const to = base(target);
    const from = source !== 'auto' && base(source);
    const han = text.match(/\p{Script=Han}/gu)?.length || 0;
    const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    const korean = /\p{Script=Hangul}/u.test(text);
    const latin = text.match(/\p{Script=Latin}+/gu) || [];
    const foreign = /[\p{L}&&[^\p{Script=Han}\p{Script=Latin}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]]/v.test(text);
    const phrase = (latin.length >= 2 && latin.join('').length >= 6) ||
      (latin.length === 1 && latin[0].length >= 4 && /[ĞğİıŞş]/u.test(latin[0]));
    if (kana || korean) {
      if (kana && korean) return undefined;
      const detected = kana ? 'ja' : 'ko';
      if (to !== detected) return detected;
      return phrase || foreign ? undefined : null;
    }
    if (han) {
      // Kanji-only headlines may have no kana. Respect a Japanese article's
      // tag, an explicit source, and a few distinctive Japanese forms.
      const japanese = from === 'ja' || (!from && (lang === 'ja' || /[駅図広対気発売読辺帰伝経]/u.test(text)));
      const detected = japanese ? 'ja' : (from || lang) === 'ko' ? 'ko' : 'zh';
      if (to !== detected) return detected;
      if (to === 'zh' && (target === 'zh-Hant') !== /^(?:zh[-_](?:Hant|HK|TW|MO))\b/i.test(from ? source : declared)) {
        return target === 'zh-Hant' ? 'zh' : 'zh-Hant';
      }
      // Keep common inline product names and acronyms on Chinese pages local,
      // while admitting actual foreign phrases in the same paragraph.
      return phrase || foreign ? undefined : null;
    }
    if (foreign) {
      if (phrase) return undefined;
      const script = scriptOf(lang);
      const aligns = script && script !== 'Latn' && hasScript(text, script);
      return aligns ? (lang === to ? null : lang) : undefined;
    }
    const latinLang = /[ĞğİıŞş]/u.test(text) && lang !== 'az' ? 'tr'
      : scriptOf(lang) === 'Latn' ? lang : undefined;
    return latinLang === to ? null : latinLang;
  }

  // Walk inline children only. Hidden descriptions, buttons and code must never
  // be sent to a translator just because a surrounding paragraph was visible.
  function read(el, source, target, manual = false) {
    if (excluded(el) || el.isContentEditable || !visible(el)) return;
    const tweet = el.matches(TWEET);
    let raw = '', declared, longest = 0, nodes = 0;
    function collect(node, lang) {
      for (const child of node.childNodes) {
        // A manual gesture should never expand into a container of paragraphs.
        if (manual && ++nodes > 512) return false;
        if (child.nodeType === Node.TEXT_NODE) {
          if (manual && raw.length + child.length > 2600) return false;
          const length = child.data.trim().length;
          const lines = tweet || manual && (length || node.childNodes.length === 1);
          raw += lines ? child.data : child.data.replace(/[\r\n]+/g, ' ');
          if (length > longest) {
            declared = lang;
            longest = length;
          }
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        if (child.matches('[data-qy-ui]')) continue;
        if (manual && child.matches(BLOCK)) return false;
        if (child.matches(SKIP)) raw += ' ';
        else if (child.localName === 'br') raw += '\n';
        // A newline-only span on X can have a zero-width bounding rectangle.
        else if (tweet && child.childNodes.length === 1 && child.firstChild?.data?.includes('\n') &&
          !child.firstChild.data.trim()) raw += child.firstChild.data;
        else if (!visible(child, true)) raw += ' ';
        else if (child.localName === 'img') {
          // Include emoji, never arbitrary image descriptions or URLs.
          if (/^[\p{Emoji}\p{Emoji_Component}]{1,32}$/u.test(child.alt) && /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(child.alt)) raw += child.alt;
        } else if (!collect(child, child.lang || lang)) return false;
      }
      return true;
    }
    if (!collect(el, el.closest('[lang]')?.lang) || manual && raw.length > 2600) return;
    const text = raw.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').trim();
    if (text.length < 2 || /^(?:https?:\/\/|www\.)\S+$/i.test(text) || /^\S+@\S+\.\S+$/.test(text)) return;
    if (/^(?:[@#$][\p{L}\d_.-]+|0x[0-9a-f]{8,}|\d+[km]?\s*(?:s|m|h|d|w|mo|yr))$/iu.test(text)) return;
    const letters = (text.match(/\p{L}/gu) || []).length;
    if (letters < 2) return;
    // Bare divs often contain controls and metadata. Short article headings
    // still qualify via the semantic tags above.
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text);
    if (!manual && !tweet && !el.matches(TEXT_BLOCK) && letters < (cjk ? 4 : 10)) return;
    const lang = hintFor(text, declared, source, target);
    if (lang !== null) return {text, lang};
  }

  function decorate(host, style) {
    const line = host.shadowRoot.firstChild;
    const mode = host.dataset.qyParagraph;
    const gap = mode === 'first' ? '0 .38em' : mode === 'only' ? '0' : '.38em 0';
    line.style.cssText = 'display:block; margin-block:' + gap + '; font-size:.96em; font-weight:400;' +
      'line-height:1.65; letter-spacing:normal; overflow-wrap:anywhere; white-space:pre-line; text-align:start;' +
      (Object.hasOwn(COLORS, style) ? COLORS[style] : COLORS.line);
  }

  function render(job, result, target) {
    const host = document.createElement('span');
    host.dataset.qyUi = '';
    host.dataset.qyParagraph = '';
    host.translate = false;
    host.lang = target;
    const line = document.createElement('span');
    line.dir = 'auto';
    line.textContent = result;
    host.attachShadow({ mode: 'open' }).append(line);
    job.host = host;
  }

  function mount({ el, host }, reading, style) {
    const only = reading === 'only';
    const size = only ? getComputedStyle(el).fontSize : 'inherit';
    host.style.cssText = 'all:revert!important;display:block!important;font:inherit!important;' +
      'color:inherit!important;text-transform:none!important;font-size:' + size + '!important;' +
      'visibility:' + (only ? 'visible' : 'inherit') + '!important';
    host.dataset.qyParagraph = reading;
    decorate(host, style);
    if (reading === 'first') el.prepend(host);
    else el.append(host);
  }

  const singles = new Map();
  function discard(job) {
    job.observer.disconnect();
    job.host?.remove();
    singles.delete(job.el);
  }
  function clearSingle() {
    for (const job of singles.values()) discard(job);
  }
  async function single(node, { translate, target = 'zh', source = 'auto', style = 'line' }) {
    if (current || document.hidden || !node?.isConnected) return 'skip';
    const shadowHost = node.getRootNode?.().host;
    if (shadowHost?.dataset.qyParagraph === 'single') node = shadowHost;
    const el = node.closest(TWEET) || node.closest(BLOCK);
    if (!el || !el.matches(TEXT_BLOCK + ',div')) return 'skip';
    for (const job of singles.values()) if (!job.el.isConnected) discard(job);
    const previous = singles.get(el);
    if (node !== previous?.host && (node.closest(SKIP) || !visible(node, true))) return 'skip';
    if (previous) {
      if (!previous.host) return 'pending';
      discard(previous);
      return 'hidden';
    }
    const input = read(el, source, target, true);
    if (!input) return 'skip';
    const { text, lang } = input;
    const job = { el, style };
    function fresh() {
      if (singles.get(el) !== job) return false;
      const now = el.isConnected && read(el, source, target, true);
      if (now?.text === text && now.lang === lang && (!job.host || job.host.parentNode === el)) return true;
      discard(job);
      return false;
    }
    // Observe only this paragraph. Recycled containers lose stale translations
    // without charging for a new translation until another explicit gesture.
    job.observer = new MutationObserver(fresh);
    job.observer.observe(el, { subtree:true, characterData:true, childList:true, attributes:true,
      attributeFilter:['alt','lang','hidden','inert','aria-hidden','translate','contenteditable','data-testid'] });
    singles.set(el, job);
    try {
      const result = (await translate(text, lang))?.trim();
      if (!fresh()) return 'stale';
      if (!result || result === text) {
        discard(job);
        return 'skip';
      }
      render(job, result, target);
      mount(job, 'single', job.style);
      return 'shown';
    } catch {
      if (singles.get(el) !== job) return 'stale';
      discard(job);
      return 'error';
    }
  }

  let current;
  function start({ translate, target = 'zh', source = 'auto', style = 'line', reading = 'dual' }) {
    stop();
    const jobs = new Map();
    const queue = new Set();
    const changed = new Set();
    const subtrees = new Set();
    let stopped = false, removed = false, timer = 0, running = 0;
    let rescan = true, initial = true;
    let sheet;

    function place({ el, host }) {
      const only = reading === 'only';
      if (only && !sheet) {
        // A detached translation instantly reveals the source. Its original
        // children stay connected, retaining listeners and animation state.
        const parent = ':has(>[data-qy-paragraph="only"])';
        sheet = new CSSStyleSheet();
        sheet.replaceSync(parent + '{visibility:hidden!important;font-size:0!important;line-height:0!important}' +
          parent + '>:not([data-qy-ui]){position:absolute!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important}');
        document.adoptedStyleSheets.push(sheet);
      }
      mount({ el, host }, reading, style);
    }

    function removeSheet() {
      if (!sheet) return;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet);
      sheet = null;
    }

    function reset(job) {
      queue.delete(job);
      job.version++;
      job.host?.remove();
      job.host = null;
      job.text = '';
      job.failed = false;
    }

    function drop(job) {
      reset(job);
      viewport.unobserve(job.el);
      jobs.delete(job.el);
    }

    function update(job) {
      const { el } = job;
      if (!job.near && !job.text) return;
      if (sheet && job.host) sheet.disabled = true;
      const { text = '', lang } = read(el, source, target) || {};
      if (job.text === text && job.lang === lang && (!job.host || job.host.parentNode === el)) return;
      reset(job);
      job.lang = lang;
      if (job.near && text) {
        job.text = text;
        queue.add(job);
      }
    }

    function unchanged(job) {
      const input = read(job.el, source, target);
      return input?.text === job.text && input?.lang === job.lang;
    }

    async function run(job) {
      const { el, text, lang, version } = job;
      running++;
      try {
        const result = (await translate(text, lang))?.trim();
        if (stopped || job.version !== version) return;
        // A site may have reused the same node before the next mutation batch.
        if (!el.isConnected || el.querySelector(BLOCK)) return drop(job);
        if (!unchanged(job)) return update(job);
        if (result && result !== text) {
          render(job, result, target);
          place(job);
        }
      } catch {
        // The caller owns engine error messages. Count once per distinct node.
        if (!stopped && job.version === version) job.failed = true;
      } finally {
        running--;
        drain();
      }
    }

    function drain() {
      while (!stopped && !document.hidden && running < 5 && queue.size) {
        const job = queue.values().next().value;
        queue.delete(job);
        if (!job.el.isConnected || job.el.querySelector(BLOCK)) {
          drop(job);
          continue;
        }
        // A previous translation may have pushed this block below the fold.
        const rect = job.el.getBoundingClientRect();
        if (!job.near || rect.bottom <= 0 || rect.top >= innerHeight) reset(job);
        else if (!unchanged(job)) update(job);
        else void run(job);
      }
    }

    const viewport = new IntersectionObserver(entries => {
      if (stopped) return;
      for (const entry of entries) {
        const job = jobs.get(entry.target);
        if (!job) continue;
        job.near = entry.isIntersecting;
        if (job.near) changed.add(job.el);
        else if (queue.has(job)) reset(job);
      }
      // Let a fast scroll settle before initiating billable requests.
      if (changed.size) schedule(initial ? 0 : 90);
      initial = false;
    }, { rootMargin: '-1px 0px' });

    // Observe leaf blocks so a <blockquote><p>…</p></blockquote> has one
    // translation. Do not inspect the text until it approaches the viewport.
    function inspect(el) {
      const job = jobs.get(el);
      if (!el.isConnected || !el.matches(BLOCK) || !el.firstChild || el.querySelector(BLOCK) || excluded(el)) {
        if (job) drop(job);
      } else if (job) {
        update(job);
      } else {
        jobs.set(el, { el, near: false, version: 0, text: '' });
        viewport.observe(el);
      }
    }

    function scan(root) {
      if (!root.isConnected) return;
      inspect(root);
      for (const el of root.querySelectorAll(BLOCK)) inspect(el);
    }

    function flush() {
      timer = 0;
      if (stopped || document.hidden) return;
      if (removed) {
        for (const job of jobs.values()) if (!job.el.isConnected) drop(job);
        removed = false;
      }
      // update() suspends the hiding rule only when inspecting a translated
      // block. Restore it before the next paint, even if the page changed.
      try {
        for (const el of changed) inspect(el);
        for (const root of subtrees) {
          let parent = root.parentElement;
          while (parent && !subtrees.has(parent)) parent = parent.parentElement;
          if (!parent) scan(root);
        }
      } finally {
        if (sheet?.disabled) sheet.disabled = false;
      }
      changed.clear();
      subtrees.clear();
      drain();
    }

    function schedule(delay = 90) {
      if (!timer && !document.hidden && !stopped) timer = setTimeout(flush, delay);
    }

    const mutations = new MutationObserver(records => {
      if (document.hidden) {
        rescan = true;
        return;
      }
      for (const m of records) {
        const el = m.target.nodeType === Node.ELEMENT_NODE ? m.target : m.target.parentElement;
        if (!el || el.closest('[data-qy-ui]')) continue;
        // A video progress bar or rolling CC can change on every frame.
        if (m.attributeName !== 'class' && el.closest(MEDIA)) continue;
        if (m.type === 'childList') {
          const added = Array.from(m.addedNodes).filter(n => !n.matches?.('[data-qy-ui]'));
          const gone = Array.from(m.removedNodes).filter(n => !n.matches?.('[data-qy-ui]'));
          if (!added.length && !gone.length) continue;
          if (gone.some(n => n.nodeType === Node.ELEMENT_NODE)) removed = true;
          for (const n of added) if (n.nodeType === Node.ELEMENT_NODE) subtrees.add(n);
        }
        if (m.type === 'attributes') subtrees.add(el);
        const owner = el.closest(BLOCK);
        if (owner) changed.add(owner);
      }
      if (changed.size || subtrees.size || removed) schedule();
    });

    function visibilityChanged() {
      if (document.hidden) {
        clearTimeout(timer);
        timer = 0;
        mutations.disconnect();
        rescan = true;
        return;
      }
      mutations.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['lang','hidden','inert','aria-hidden','translate','contenteditable','open','role','data-testid']
      });
      if (rescan && document.body) {
        removed = true;
        subtrees.add(document.body);
        rescan = false;
      }
      schedule(0);
    }

    current = {
      stop() {
        stopped = true;
        document.removeEventListener('visibilitychange', visibilityChanged);
        mutations.disconnect();
        viewport.disconnect();
        clearTimeout(timer);
        removeSheet();
        for (const job of jobs.values()) job.host?.remove();
        jobs.clear();
        queue.clear();
      },
      setStyle(value) {
        style = value;
        for (const job of jobs.values()) if (job.host) decorate(job.host, style);
      },
      setReading(value) {
        if (value === reading) return;
        reading = value;
        if (reading !== 'only') removeSheet();
        for (const job of jobs.values()) if (job.host?.parentNode === job.el) place(job);
      },
      status() {
        let count = 0, failed = 0;
        for (const job of jobs.values()) {
          if (job.host?.isConnected) count++;
          if (job.failed) failed++;
        }
        const state = running || queue.size ? 'translating' : count ? 'active' : 'waiting';
        return { state, count, failed };
      }
    };
    document.addEventListener('visibilitychange', visibilityChanged);
    visibilityChanged();
  }

  function stop() {
    clearSingle();
    current?.stop();
    current = null;
  }
  globalThis.QYPage = {
    start, stop, single, clearSingle, blank,
    status: () => current?.status() || { state: 'off', count: 0, failed: 0 },
    setStyle(value) {
      current?.setStyle(value);
      for (const job of singles.values()) {
        job.style = value;
        if (job.host) decorate(job.host, value);
      }
    },
    setReading: value => current?.setReading(value)
  };
})();
