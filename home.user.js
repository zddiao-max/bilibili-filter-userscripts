// ==UserScript==
// @name         B站首页过滤 BIG DIO
// @namespace    http://tampermonkey.net/
// @version      19.1
// @description  B站首页黑名单、标题关键词与5万播放量过滤；增量处理新卡片并隐藏完整网格项
// @license      LicenseRef-MITNC-Extended-1.0; https://github.com/zddiao-max/bilibili-filter-userscripts/blob/main/LICENSE
// @match        *://www.bilibili.com/*
// @exclude      *://www.bilibili.com/video/*
// @exclude      *://www.bilibili.com/v/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    const blacklist = [
        "张召忠", "金灿荣教授", "观察者网", "张维为", "大漠叔叔", "罗胖罗振宇",
        "温铁军", "观视频工作室", "沈逸老师", "卢克文工作室", "九边视频", "房兵",
        "杜文龙", "陈平眉山论剑", "波士顿圆脸", "赛雷系列", "孤烟暮蝉", "牛弹琴",
        "翟东升", "地球知识局", "乌鸦校尉CaptainWuya", "历史调研室", "张捷财经观察", "宋晓军",
        "差评系列", "潮妈", "独夫之心", "大头鹰", "峰哥亡命天涯（乔戈里峰）", "平原公子",
        "林霖心医", "远方青木", "傅正_", "董佳宁", "席亚洲", "飞羽社",
        "TomCat团座", "冲浪普拉斯", "胡律师看法", "王世怡", "双尾彗星", "沈雁冰",
        "所长林超", "火星方阵", "罗富强观察室", "棱镜talk", "章律YOYO", "磊哥聊政经",
        "斯奎奇大王", "老王聊天", "寶島台灣-雲林青年", "学院派Academia", "小牧phenix", "李翔看世界",
        "冯无畏", "灯塔破壁人李晨", "校尉说", "志新观天下", "山河君Ace", "西凉贾文和",
        "熹天取经", "瓜熟迪落拉", "牧云隨風", "-战舰波将金-", "红色幻想乡B号机形态", "半耳聆",
        "尖峰苏打", "官仁羽生", "风平凪", "燕三嘤嘤嘤", "麻薯波比呀", "未明子",
        "阳和平", "乡建茶舍", "台灣館長", "历史哥李易修", "嘎嘎爱说话系列", "不严肃问题研究室",
        "寒国人台湾官方", "章北海official", "李雪花故事大王", "汉男王工", "张司令sammy", "耿同学讲故事",
        "煮夫亮哥系列", "孟德斯韭", "绝情修理工", "三礼知天下", "收手机的CC","转生成为毛毛",
    ];

    // 标题关键词黑名单
    // 视频标题中只要包含任意一个关键词，就直接隐藏整张视频卡片。
    const titleBlacklist = [
        "排行","夯","震惊","到底","速看","吓坏","自助"
    ];

    const KILL_LIMIT = 50_000;
    const GOLD_LIMIT = 9_999_999;
    const ROOT_CLASS = 'big-dio-filter-home';
    const STYLE_ID = 'big-dio-filter-style';

    const dirtyCards = new Set();
    const cardSignatures = new WeakMap();

    function buildKeywordPattern(keywords, flags = '') {
        const escaped = keywords
            .map((keyword) => String(keyword).trim())
            .filter(Boolean)
            .map((keyword) =>
                keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            );

        return escaped.length
            ? new RegExp(escaped.join('|'), flags)
            : null;
    }

    const blacklistPattern = buildKeywordPattern(blacklist);
    const titleBlacklistPattern = buildKeywordPattern(titleBlacklist, 'i');

    const stats = {
        fullScans: 0,
        flushes: 0,
        queuedCards: 0,
        processedCards: 0,
        skippedUnchanged: 0
    };

    let flushTimer = null;
    let fullScanTimer = null;

    window.__BIG_DIO_HOME_FILTER_STATS__ = stats;

    const style = document.createElement('style');
    style.id = STYLE_ID;

    style.textContent = `
        html.${ROOT_CLASS} .bili-video-card:not([data-big-dio-filter="show"]) {
            visibility: hidden !important;
            pointer-events: none !important;
        }

        html.${ROOT_CLASS} [data-big-dio-filter="hide"] {
            display: none !important;
        }

        html.${ROOT_CLASS} .ad-report,
        html.${ROOT_CLASS} .recommended-swipe,
        html.${ROOT_CLASS} .gg-floor-module,
        html.${ROOT_CLASS} .bili-video-card__ad-icon {
            display: none !important;
        }

        html.${ROOT_CLASS} .is-gold-card {
            outline: 4px solid #FFD700 !important;
            outline-offset: -4px;
            box-shadow: 0 0 15px rgba(255, 215, 0, .6) !important;
        }
    `;

    function isHomePage() {
        return location.hostname === 'www.bilibili.com'
            && (
                location.pathname === '/'
                || location.pathname === '/index.html'
            );
    }

    function updatePageScope() {
        document.documentElement.classList.toggle(
            ROOT_CLASS,
            isHomePage()
        );
    }

    function injectStyle() {
        if (
            document.head
            && !document.getElementById(STYLE_ID)
        ) {
            document.head.appendChild(style);
        }
    }

    function parsePlayCount(text) {
        if (!text) return null;

        const normalized = text
            .replace(/,/g, '')
            .trim();

        const match = normalized.match(
            /(\d+(?:\.\d+)?)(亿|万)?/
        );

        if (!match) return null;

        const value = Number.parseFloat(match[1]);

        if (!Number.isFinite(value)) {
            return null;
        }

        if (match[2] === '亿') {
            return Math.round(value * 100_000_000);
        }

        if (match[2] === '万') {
            return Math.round(value * 10_000);
        }

        return Math.round(value);
    }

    function getCardPlayCount(card) {
        for (const prefix of ['bili-video-card', 'bili-cover-card']) {
            const item = card.querySelector(`.${prefix}__stats--item:first-child`);
            if (item) return parsePlayCount(item.textContent);
        }

        // 旧版左侧统计区可能同时含弹幕数，只读首项，空值等下一次更新。
        const left = card.querySelector(
            '.bili-video-card__stats--left, .bili-cover-card__stats--left'
        );
        if (!left) return null;
        const first = [...left.childNodes].find(node =>
            node.nodeType === Node.TEXT_NODE ? node.textContent.trim()
                : node.nodeType === Node.ELEMENT_NODE && !node.matches('svg, i')
        );
        return parsePlayCount(first?.textContent);
    }

    // 获取视频标题
    function getCardTitle(card) {
        const titleSelectors = [
            '.bili-video-card__info--tit a',
            '.bili-video-card__info--tit',
            '.bili-cover-card__title a',
            '.bili-cover-card__title',
            'h3 a[title]',
            'h3 a',
            'a[title][href*="/video/"]',
        ];

        for (const selector of titleSelectors) {
            const element = card.querySelector(selector);

            if (!element) {
                continue;
            }

            const title = (
                element.getAttribute('title')
                || element.textContent
                || ''
            )
                .replace(/\s+/g, ' ')
                .trim();

            if (title) {
                return title;
            }
        }

        return '';
    }

    const WRAPPER = '.bili-feed-card, .feed-card';

    function getLayoutItem(card) {
        const wrapper =
            card.closest(WRAPPER);

        if (
            !wrapper
            || wrapper.querySelectorAll(
                '.bili-video-card'
            ).length !== 1
        ) {
            return card;
        }

        let layoutItem = wrapper;
        let parent = layoutItem.parentElement;

        while (
            parent?.matches(WRAPPER)
            && parent.querySelectorAll(
                '.bili-video-card'
            ).length === 1
        ) {
            layoutItem = parent;
            parent = layoutItem.parentElement;
        }

        return layoutItem;
    }

    function setCardState(
        card,
        state,
        count = null,
        layoutItem = getLayoutItem(card)
    ) {

        if (
            card.getAttribute(
                'data-big-dio-filter'
            ) !== state
        ) {
            card.setAttribute(
                'data-big-dio-filter',
                state
            );
        }

        if (
            layoutItem !== card
            && layoutItem.getAttribute(
                'data-big-dio-filter'
            ) !== state
        ) {
            layoutItem.setAttribute(
                'data-big-dio-filter',
                state
            );
        }

        if (
            count !== null
            && card.getAttribute(
                'data-big-dio-count'
            ) !== String(count)
        ) {
            card.setAttribute(
                'data-big-dio-count',
                String(count)
            );
        }

        if (count === null) card.removeAttribute('data-big-dio-count');

        card.classList.toggle(
            'is-gold-card',
            state === 'show'
            && count >= GOLD_LIMIT
        );
    }

    function processCard(card) {
        if (
            !card.isConnected
            || !card.matches('.bili-video-card')
        ) {
            return;
        }

        const text =
            card.textContent || '';

        // 单独读取标题
        const title =
            getCardTitle(card);

        const href =
            card.querySelector('a[href]')
                ?.getAttribute('href')
            || '';

        const count = getCardPlayCount(card);
        const signature =
            `${count}\n${href}\n${title}\n${text}`;

        const currentState =
            card.getAttribute(
                'data-big-dio-filter'
            );

        const layoutItem =
            getLayoutItem(card);

        if (
            cardSignatures.get(card) === signature
            && currentState
            && (
                layoutItem === card
                || layoutItem.getAttribute(
                    'data-big-dio-filter'
                ) === currentState
            )
        ) {
            stats.skippedUnchanged += 1;
            return;
        }

        cardSignatures.set(
            card,
            signature
        );

        stats.processedCards += 1;

        // 原有黑名单过滤
        if (
            blacklistPattern?.test(text)
        ) {
            setCardState(
                card,
                'hide', null, layoutItem
            );

            return;
        }

        // 新增：
        // 只检查视频标题
        if (
            titleBlacklistPattern?.test(title)
        ) {
            setCardState(
                card,
                'hide', null, layoutItem
            );

            return;
        }


        if (count === null) {
            setCardState(
                card,
                'pending', null, layoutItem
            );

            return;
        }

        // 低于5万播放量隐藏
        if (count < KILL_LIMIT) {
            setCardState(
                card,
                'hide',
                count, layoutItem
            );

            return;
        }

        setCardState(
            card,
            'show',
            count, layoutItem
        );
    }

    function getFilterCards() {
        return document.querySelectorAll('.bili-video-card');
    }

    function flushDirtyCards() {
        flushTimer = null;

        updatePageScope();

        if (!isHomePage()) {
            dirtyCards.clear();
            return;
        }

        const cards = [
            ...dirtyCards
        ];

        dirtyCards.clear();

        stats.flushes += 1;

        cards.forEach(
            processCard
        );
    }

    function scheduleFlush() {
        if (
            flushTimer !== null
        ) {
            return;
        }

        flushTimer =
            setTimeout(
                flushDirtyCards,
                50
            );
    }

    function queueCard(card) {
        if (
            !card
            || dirtyCards.has(card)
        ) {
            return;
        }

        dirtyCards.add(card);

        stats.queuedCards += 1;

        scheduleFlush();
    }

    function queueAffectedNode(node, structural = false) {
        const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        const card = element?.closest('.bili-video-card');
        if (card) return queueCard(card);
        if (!structural) return;

        // 单卡变多卡、移出或换壳时，撤销旧容器上的隐藏。
        for (let box = element?.closest(WRAPPER); box; box = box.parentElement?.closest(WRAPPER)) {
            const cards = box.querySelectorAll('.bili-video-card');
            if (cards.length !== 1 || getLayoutItem(cards[0]) !== box) {
                box.removeAttribute('data-big-dio-filter');
            }
            if (cards.length === 1) queueCard(cards[0]);
        }
    }

    function fullScan() {
        fullScanTimer = null;

        updatePageScope();

        if (!isHomePage()) {
            return;
        }

        stats.fullScans += 1;

        getFilterCards()
            .forEach(
                queueCard
            );
    }

    function scheduleFullScan() {
        clearTimeout(
            fullScanTimer
        );

        fullScanTimer =
            setTimeout(
                fullScan,
                50
            );
    }

    function startObserver() {
        if (!document.body) {
            setTimeout(
                startObserver,
                50
            );

            return;
        }

        const observer =
            new MutationObserver(
                (mutations) => {
                    const added = new Set();
                    const changed = new Set();
                    for (const { type, target, addedNodes, attributeName, oldValue } of mutations) {
                        if (attributeName === 'class') {
                            const oldClasses = (oldValue || '').split(/\s+/);
                            const wasCard = oldClasses.includes('bili-video-card');
                            const wasBox = oldClasses.some(c => c === 'feed-card' || c === 'bili-feed-card');
                            const isBox = target.matches(WRAPPER);
                            if (wasCard && !target.matches('.bili-video-card')) {
                                target.removeAttribute('data-big-dio-filter');
                                target.removeAttribute('data-big-dio-count');
                                target.classList.remove('is-gold-card');
                            }
                            if (wasCard !== target.matches('.bili-video-card') || wasBox !== isBox) {
                                if (target.parentElement) changed.add(target.parentElement);
                            }
                            if (target.hasAttribute('data-big-dio-filter') && !target.matches(WRAPPER + ', .bili-video-card')) {
                                target.removeAttribute('data-big-dio-filter');
                            }
                            if (wasBox !== isBox) changed.add(target);
                        }
                        if (type === 'childList') {
                            changed.add(target);
                            for (const node of addedNodes) {
                                if (node.nodeType === Node.ELEMENT_NODE) added.add(node);
                            }
                        } else queueAffectedNode(target);
                    }
                    changed.forEach(node => queueAffectedNode(node, true));
                    for (const node of added) {
                        if (!node.isConnected || node.parentElement?.closest('.bili-video-card')) continue;
                        if (node.matches('.bili-video-card')) queueCard(node);
                        else {
                            // 脱离文档期间复用的容器不会触发本 observer。
                            const collect = item => {
                                if (item.matches('.bili-video-card')) queueCard(item);
                                else queueAffectedNode(item, true);
                            };
                            if (node.hasAttribute('data-big-dio-filter')) collect(node);
                            node.querySelectorAll('.bili-video-card, [data-big-dio-filter]').forEach(collect);
                        }
                    }
                }
            );

        observer.observe(
            document.body,
            {
                childList: true,
                characterData: true,
                attributes: true,
                attributeOldValue: true,
                attributeFilter: [
                    'class',
                    'href',
                    'title'
                ],
                subtree: true,
            }
        );

        fullScan();
    }

    injectStyle();

    const headTimer =
        setInterval(
            () => {
                injectStyle();

                if (document.head) {
                    clearInterval(
                        headTimer
                    );
                }
            },
            50
        );

    window.addEventListener(
        'popstate',
        scheduleFullScan
    );

    window.addEventListener(
        'hashchange',
        scheduleFullScan
    );

    document.addEventListener(
        'visibilitychange',
        () => {
            if (!document.hidden) {
                scheduleFullScan();
            }
        }
    );

    startObserver();
})();