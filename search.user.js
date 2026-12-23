// ==UserScript==
// @name         B站搜索结果过滤 BIG DIO
// @namespace    http://tampermonkey.net/
// @version      1.7
// @description  增量过滤 B 站搜索结果中的广告、直播及黑名单内容；隐藏外层卡片，不删除节点
// @license      LicenseRef-MITNC-Extended-1.0; https://github.com/zddiao-max/bilibili-filter-userscripts/blob/main/LICENSE
// @match        *://search.bilibili.com/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    const BLACKLIST_KEYWORDS = [
        '直播中', '广告', '推荐', '抽奖',
        '张召忠','金灿荣教授','观察者网','张维为','大漠叔叔','罗胖罗振宇','温铁军',
        '观视频工作室','沈逸老师','卢克文工作室','九边视频','房兵','杜文龙',
        '陈平眉山论剑','波士顿圆脸','赛雷系列','孤烟暮蝉','牛弹琴','翟东升',
        '地球知识局','乌鸦校尉CaptainWuya','历史调研室','张捷财经观察','宋晓军',
        '差评系列','潮妈','独夫之心','大头鹰','峰哥亡命天涯（乔戈里峰）',
        '平原公子','林霖心医','远方青木','傅正_','董佳宁','席亚洲',
        '飞羽社','TomCat团座','冲浪普拉斯','胡律师看法','王世怡','双尾彗星',
        '沈雁冰','所长林超','火星方阵','罗富强观察室','棱镜talk','章律YOYO',
        '磊哥聊政经','斯奎奇大王','老王聊天','寶島台灣-雲林青年','学院派Academia',
        '小牧phenix','李翔看世界','冯无畏','灯塔破壁人李晨','校尉说','志新观天下',
        '山河君Ace','西凉贾文和','熹天取经','瓜熟迪落拉','牧云隨風',
        '-战舰波将金-','红色幻想乡B号机形态','半耳聆','尖峰苏打','官仁羽生',
        '风平凪','燕三嘤嘤嘤','麻薯波比呀','未明子','阳和平','乡建茶舍','台灣館長',
        '历史哥李易修','嘎嘎爱说话系列','不严肃问题研究室','寒国人台湾官方',
        '章北海official','李雪花故事大王','汉男王工','张司令sammy','耿同学讲故事',
        '煮夫亮哥系列','孟德斯韭','绝情修理工','三礼知天下'
    ];

    const CARD_SELECTOR = '.video-list-item, .search-page-item, .bili-video-card';
    const FILTER_ATTR = 'data-big-dio-search-filter';
    const STYLE_ID = 'big-dio-search-filter-style';
    const dirtyCards = new Set();
    const cardSignatures = new WeakMap();
    const blacklistPattern = new RegExp(
        BLACKLIST_KEYWORDS.map((keyword) => keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    );
    const stats = { fullScans: 0, flushes: 0, queuedCards: 0, processedCards: 0, skippedUnchanged: 0 };
    let flushTimer = null;
    let fullScanTimer = null;

    window.__BIG_DIO_SEARCH_FILTER_STATS__ = stats;

    // 保留 B 站的原始节点及其组件状态，只隐藏，不使用 remove()。
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `[${FILTER_ATTR}="hide"] { display: none !important; }`;

    function injectStyle() {
        if (document.head && !document.getElementById(STYLE_ID)) {
            document.head.appendChild(style);
        }
    }

    function getOuterCards() {
        const candidates = [...document.querySelectorAll(CARD_SELECTOR)];
        return candidates.filter((card) => !card.parentElement?.closest(CARD_SELECTOR));
    }

    function getOuterCard(node) {
        const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
        if (!element) return null;

        let card = element.closest?.(CARD_SELECTOR);
        if (!card) return null;

        let parentCard = card.parentElement?.closest(CARD_SELECTOR);
        while (parentCard) {
            card = parentCard;
            parentCard = card.parentElement?.closest(CARD_SELECTOR);
        }

        return card;
    }

    function getCardFacts(card) {
        const text = card.textContent || '';
        const ad = '.ad-report, .bili-video-card__info--ad, .bili-video-card__ad-icon';
        const live = '.bili-video-card__info--live, .bili-video-card__info--living, .bili-live-card';
        const isAd = card.matches(ad) || Boolean(card.querySelector(ad));
        const isLive = card.matches(live) || Boolean(card.querySelector(live));
        return { text, isAd, isLive };
    }

    // 单链保留最外层布局项，出现并列卡片时分别判断各分支。
    function processGroup(root) {
        if (!root.isConnected || !root.matches(CARD_SELECTOR)) return;
        const children = new Map();
        for (const item of root.querySelectorAll(CARD_SELECTOR)) {
            const parent = item.parentElement.closest(CARD_SELECTOR);
            if (!children.has(parent)) children.set(parent, []);
            children.get(parent).push(item);
        }
        function visit(card) {
            let branch = card;
            while (children.get(branch)?.length === 1) {
                branch = children.get(branch)[0];
                branch.removeAttribute(FILTER_ATTR);
            }
            if (!children.has(branch)) return processCard(card);
            card.removeAttribute(FILTER_ATTR);
            children.get(branch).forEach(visit);
        }
        visit(root);
    }

    function processCard(card) {
        if (!card.isConnected) return;

        const facts = getCardFacts(card);
        const signature = `${facts.isAd ? 1 : 0}${facts.isLive ? 1 : 0}\n${facts.text}`;
        const currentState = card.getAttribute(FILTER_ATTR);

        if (cardSignatures.get(card) === signature && currentState) {
            stats.skippedUnchanged += 1;
            return;
        }

        cardSignatures.set(card, signature);
        stats.processedCards += 1;
        const nextState = (facts.isAd || facts.isLive || blacklistPattern.test(facts.text)) ? 'hide' : 'show';
        if (currentState !== nextState) card.setAttribute(FILTER_ATTR, nextState);
    }

    function flushDirtyCards() {
        flushTimer = null;
        const cards = [...dirtyCards];
        dirtyCards.clear();
        stats.flushes += 1;
        cards.forEach(processGroup);
    }

    function scheduleFlush() {
        if (flushTimer !== null) return;
        flushTimer = setTimeout(flushDirtyCards, 60);
    }

    function queueCard(card) {
        if (!card || dirtyCards.has(card)) return;
        dirtyCards.add(card);
        stats.queuedCards += 1;
        scheduleFlush();
    }

    function queueAffectedNode(node, scanAdded = false) {
        const card = getOuterCard(node);
        if (card) {
            queueCard(card);
            return true;
        }
        if (scanAdded && node.nodeType === Node.ELEMENT_NODE) {
            node.querySelectorAll(CARD_SELECTOR).forEach(item => queueCard(getOuterCard(item)));
        }
    }

    function fullScan() {
        fullScanTimer = null;
        stats.fullScans += 1;
        getOuterCards().forEach(processGroup);
    }

    function scheduleFullScan() {
        clearTimeout(fullScanTimer);
        fullScanTimer = setTimeout(fullScan, 60);
    }

    function startObserver() {
        if (!document.body) {
            setTimeout(startObserver, 50);
            return;
        }

        const observer = new MutationObserver((mutations) => {
            const added = new Set();
            for (const { target, type, attributeName, addedNodes } of mutations) {
                if (attributeName === 'class' && target.hasAttribute(FILTER_ATTR)
                    && !target.matches(CARD_SELECTOR)) {
                    target.removeAttribute(FILTER_ATTR);
                    added.add(target);
                }
                if (queueAffectedNode(target) || type !== 'childList') continue;
                for (const node of addedNodes) {
                    if (node.nodeType === Node.ELEMENT_NODE) added.add(node);
                }
            }
            for (const node of added) {
                if (node.isConnected) queueAffectedNode(node, true);
            }
        });

        observer.observe(document.body, {
            childList: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['class', 'href', 'title'],
            subtree: true,
        });
        fullScan();
    }

    injectStyle();
    const headTimer = setInterval(() => {
        injectStyle();
        if (document.head) clearInterval(headTimer);
    }, 50);

    window.addEventListener('popstate', scheduleFullScan);
    window.addEventListener('hashchange', scheduleFullScan);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) scheduleFullScan();
    });
    startObserver();
})();
