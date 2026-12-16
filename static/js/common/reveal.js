/**
 * 全站唯一 Reveal 控制器（错峰淡入上移 / 双向显隐）
 *
 * 全站只有这一套显隐引擎，统一管理所有页面的"错峰淡入上移"，
 * 不再散落多个 IntersectionObserver 或 scroll/resize 监听。
 *
 * 核心行为：
 *   1. 初始状态：完全不在视口（含缓冲）的元素为 hidden；首屏 / 已在
 *      视口缓冲区的元素在加载完成后立即错峰显示，不长期空白。
 *   2. 显示条件（快进入）：rect.top < vh * (1 + ENTER_BUFFER) 且
 *      rect.bottom > -vh * ENTER_BUFFER；满足后进入 visible，按同批进入顺序
 *      分配 --reveal-delay = min(index * STAGGER_STEP, STAGGER_MAX)；已 visible 不重播。
 *   3. 隐藏条件（完全越过缓冲）：rect.bottom < -vh * EXIT_BUFFER 或
 *      rect.top > vh * (1 + EXIT_BUFFER)；连续满足 HIDE_DEBOUNCE 才真正隐藏；
 *      期间回到视口 / 缓冲立即取消隐藏。
 *   4. 退场不加错峰：隐藏时 --reveal-delay 归零；进场动画播完后也把
 *      --reveal-delay 清零，避免卡片的 :hover 过渡带上错峰延迟。
 *   5. 全局唯一：单个 rAF 节流统一处理 scroll / resize / visualViewport。
 *   6. 移动端：高度取 visualViewport.height || innerHeight；pageshow /
 *      visibilitychange / touchend 后做一次位置校准；回弹滚动、地址栏伸缩
 *      靠"隐藏防抖 + 迟滞带"保证已显示元素不立刻变透明。
 *   7. 全站动态 DOM：暴露 window.__initReveal(root)，并用 MutationObserver
 *      自动接管新增节点（筛选 / 分页 / 搜索 / 标签切换 / CMS 注入 / 路由切换）。
 *   8. 兼容：无 requestAnimationFrame 直接全部显示；prefers-reduced-motion
 *      无动画直接显隐；脚本异常时内容保持可见（隐藏态只由本脚本施加）。
 *
 * 统一标记：
 *   class  reveal-item
 *   data-reveal-state="hidden|visible"
 *   class  is-reveal-visible
 *   CSS 变量 --reveal-delay
 */

(function () {
    "use strict";

    // 参与淡入上移的元素：区块 + 归档时间线卡片 + 项目卡片 + 相册卡片。
    // .project-card / .album-card 由其父区块（.work / .page-block）整体淡入，进场时被去重跳过；
    // 仅在父区块已可见后新插入（如筛选重建 / 相册异步补卡）时才独立错峰入场。
    var SELECTOR = ".stack-strip, .work, .page-block:not(.timeline-block), .timeline-item:not(.skel-item), .project-card, .album-card";

    var CLASS_ITEM = "reveal-item";
    var ATTR_STATE = "data-reveal-state";
    var CLASS_VISIBLE = "is-reveal-visible";
    var VAR_DELAY = "--reveal-delay";

    // 进入缓冲：元素边缘进入该缓冲即开始错峰淡入（视口高度倍数）
    var ENTER_BUFFER = 0.08;
    // 退出缓冲：完全越过该缓冲才隐藏（比进入缓冲更宽，形成迟滞，避免反复闪烁）
    var EXIT_BUFFER = 0.18;
    var HIDE_DEBOUNCE = 150;   // 隐藏防抖（ms）
    var STAGGER_STEP = 60;     // 同批错峰步进（ms）
    var STAGGER_MAX = 240;     // 同批错峰上限（ms）
    var DURATION_MS = 450;     // 进场 / 退场时长（与 CSS .reveal-item 的 .45s 一致）

    // 无 rAF：直接全部显示（渐进增强兜底）
    if (typeof window.requestAnimationFrame !== "function") {
        window.__initReveal = function () {};
        return;
    }

    var reduceMotion = !!(window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    var started = false;
    var ticking = false;
    var els = [];
    var elSet = new Set();
    var hideTimers = new WeakMap();
    var delayTimers = new WeakMap();

    function viewportHeight() {
        var vv = window.visualViewport;
        return (vv && vv.height) || window.innerHeight || document.documentElement.clientHeight || 0;
    }

    function isRendered(el) {
        // display:none（含 hidden 属性或祖先隐藏）时没有客户端矩形
        return el.getClientRects().length > 0;
    }

    function state(el) {
        return el.getAttribute(ATTR_STATE);
    }

    function setDelay(el, ms) {
        el.style.setProperty(VAR_DELAY, ms + "ms");
    }

    function clearTimer(map, el) {
        var t = map.get(el);
        if (t) {
            window.clearTimeout(t);
            map.delete(el);
        }
    }

    function setHidden(el) {
        el.classList.add(CLASS_ITEM); // 施加隐藏态（.reveal-item 默认 opacity:0）
        el.setAttribute(ATTR_STATE, "hidden");
        el.classList.remove(CLASS_VISIBLE);
        setDelay(el, 0);
    }

    // 是否被尚未显现的父区块整体淡入（去重，避免父子双层动画叠加）
    function hasHiddenRevealAncestor(el) {
        var p = el.parentElement;
        while (p) {
            if (p.getAttribute(ATTR_STATE) === "hidden") return true;
            p = p.parentElement;
        }
        return false;
    }

    function prune() {
        if (!els.length) return;
        var kept = [];
        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (el.isConnected !== false) {
                kept.push(el);
            } else {
                elSet.delete(el);
                clearTimer(hideTimers, el);
                clearTimer(delayTimers, el);
            }
        }
        els = kept;
    }

    function register(root) {
        prune();
        var nodes = (root || document).querySelectorAll(SELECTOR);
        Array.prototype.forEach.call(nodes, function (el) {
            if (elSet.has(el)) return;
            if (hasHiddenRevealAncestor(el)) return; // 父区块整体淡入，子卡片不单独接管
            elSet.add(el);
            els.push(el);
            setHidden(el); // 初始隐藏态（只定终值，不播动画）
        });
    }

    function show(el, delayMs) {
        clearTimer(hideTimers, el); // 进入缓冲，取消任何未触发的隐藏
        clearTimer(delayTimers, el);
        if (!reduceMotion) {
            setDelay(el, delayMs);
            // 进场动画播完后把 --reveal-delay 清零，避免卡片 :hover 的过渡带上错峰延迟
            delayTimers.set(el, window.setTimeout(function () {
                delayTimers.delete(el);
                setDelay(el, 0);
            }, DURATION_MS + delayMs + 100));
        }
        el.setAttribute(ATTR_STATE, "visible");
        el.classList.add(CLASS_VISIBLE);
    }

    function hide(el) {
        clearTimer(hideTimers, el);
        clearTimer(delayTimers, el);
        if (!reduceMotion) {
            setDelay(el, 0); // 退场不加错峰
        }
        el.classList.remove(CLASS_VISIBLE);
        el.setAttribute(ATTR_STATE, "hidden");
    }

    function scheduleHide(el) {
        if (hideTimers.has(el)) return;
        hideTimers.set(el, window.setTimeout(function () {
            hideTimers.delete(el);
            // 再次确认仍完全越界才真正隐藏
            var rect = el.getBoundingClientRect();
            var h = viewportHeight();
            if (rect.bottom < -h * EXIT_BUFFER || rect.top > h * (1 + EXIT_BUFFER)) {
                hide(el);
            }
        }, HIDE_DEBOUNCE));
    }

    function update() {
        ticking = false;
        if (!started) return;

        var h = viewportHeight();
        if (!h) return;

        var entering = [];

        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (!isRendered(el)) continue; // display:none：既不显示也不隐藏

            var rect = el.getBoundingClientRect();
            var st = state(el);

            if (st === "visible") {
                var out = rect.bottom < -h * EXIT_BUFFER || rect.top > h * (1 + EXIT_BUFFER);
                if (out) {
                    scheduleHide(el);
                } else {
                    clearTimer(hideTimers, el);
                }
            } else {
                var inView = rect.top < h * (1 + ENTER_BUFFER) && rect.bottom > -h * ENTER_BUFFER;
                if (inView) {
                    entering.push(el);
                } else {
                    clearTimer(hideTimers, el);
                }
            }
        }

        // 同批进入：按进入顺序分配错峰，封顶
        for (var k = 0; k < entering.length; k++) {
            show(entering[k], Math.min(k * STAGGER_STEP, STAGGER_MAX));
        }
    }

    function scheduleUpdate() {
        if (ticking || !started) return;
        ticking = true;
        window.requestAnimationFrame(update);
    }

    function bindEvents() {
        window.addEventListener("scroll", scheduleUpdate, { passive: true });
        window.addEventListener("resize", scheduleUpdate, { passive: true });

        var vv = window.visualViewport;
        if (vv) {
            vv.addEventListener("scroll", scheduleUpdate, { passive: true });
            vv.addEventListener("resize", scheduleUpdate, { passive: true });
        }

        document.addEventListener("touchend", scheduleUpdate, { passive: true });
        window.addEventListener("pageshow", scheduleUpdate);
        document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "visible") scheduleUpdate();
        });
    }

    function bindMutation() {
        var observer = new MutationObserver(function (mutations) {
            var dirty = false;
            for (var i = 0; i < mutations.length; i++) {
                var m = mutations[i];
                if ((m.type === "childList" && m.addedNodes.length) || m.type === "attributes") {
                    dirty = true;
                    break;
                }
            }
            if (!dirty) return;
            register(document); // 新节点先登记隐藏态，再统一校准
            scheduleUpdate();
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["hidden", "class"]
        });
    }

    function begin() {
        if (started) return;
        started = true;
        register(document);
        scheduleUpdate();
    }

    // 对外 API：动态渲染 / 筛选 / 分页 / 路由切换后调用，重新接管 root 下的新元素
    window.__initReveal = function (root) {
        register(root || document);
        if (started) scheduleUpdate();
    };

    // 初始登记（此刻加载层仍遮住画面，先施加隐藏态避免闪出最终画面）
    register(document);
    bindMutation();
    bindEvents();

    if (typeof window.__pageLoaderOnFinish === "function") {
        window.__pageLoaderOnFinish(begin);
    } else {
        begin();
    }
})();