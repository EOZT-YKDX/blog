/**
 * 归档页渲染
 * 页面加载时通过 fetch 请求 data/archive.json 动态获取归档列表，
 * 按日期全局降序后，在同一根中轴线上左右交替渲染卡片（单列时间线）。
 *
 * 结构：
 *   时间线容器 #archive-timeline（flex 单列，::before 为贯穿中央的轴线）
 *     年份节点 .timeline-year-wrap > .timeline-year（居中，进入新年份时插入）
 *     记录节点 .timeline-item.left/right（左右交替，直接挂在容器下）
 *       .timeline-card
 *         .card-header（日期/标题/简述，始终可见）
 *         .card-body-wrapper（grid 折叠容器）> .card-body-content（正文内容）
 *       .timeline-connector（连接卡片与中轴的横向虚线）
 *       .timeline-dot（中轴圆点）
 *
 * 数据流程：
 *   1. 初始化：fetch data/archive.json -> 数据返回前显示扫光骨架时间线（减少动态时跳过）
 *             -> 请求失败或列表为空显示「暂时还没有任何归档记录」
 *   2. 排序：按日期全局降序（最新在前），左右按全局索引奇偶交替；
 *             相邻两篇文章（无论左右）按天数差计算 margin-top，
 *             天数差越大间距越大（20px + 天数差 * 2px，上限 100px）
 *   3. 年份：遍历到新年份时插入居中年份节点，并重置间距基准（该年第一篇不再与上年末篇比较）
 *   4. 展开：点击卡片通过 grid-template-rows 过渡平滑展开 .card-body-content；
 *             正文优先用内嵌 body 字段，其次按需请求 url（GitHub Markdown），
 *             两者都为空时显示「敬请期待」占位提示
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // ========== 常量 ==========
    // 归档数据地址（相对站点根，与其它页面 data/*.json 保持一致）
    const DATA_URL = "./data/archive.json";

    // 列表级提示文案
    const LIST_EMPTY = "暂时还没有任何归档记录";

    // 卡片正文为空时的占位提示
    const TIP_EMPTY = '<p class="empty-tip">目前站长还没留下完整文章，敬请期待</p>';
    // 按需请求 url 时的过渡提示
    const TIP_LOADING = '<p class="loading-tip">正在加载文章...</p>';
    const TIP_ERROR   = '<p class="error-tip">文章加载失败，请稍后再试</p>';

    // 正文末尾的「收起」按钮（追加在 .card-body-content 最下方）
    const COLLAPSE_BTN = '<div class="collapse-btn-wrap"><button type="button" class="btn-collapse">收起内容</button></div>';

    // 写入正文内容，并统一在末尾追加「收起」按钮
    function setBodyContent(content, html) {
        content.innerHTML = html + COLLAPSE_BTN;
    }

    // ========== 正文解析 ==========

    // marked 缺失 / 解析失败时的兜底：转义后按行输出，保证内容可见且不被注入
    function escapeFallback(text) {
        return text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/\r\n?|\n/g, "<br>");
    }

    // 用 marked 解析正文（Markdown 与 HTML 混排），返回 HTML 字符串。
    // 统一剥离 BOM 与开头的 YAML Frontmatter，避免被当作正文渲染。
    function renderBody(md) {
        const text = String(md || "")
            .replace(/^\uFEFF/, "")                     // 去掉可能的 BOM
            .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ""); // 剥离 YAML Frontmatter

        // marked 未加载（CDN 被拦截 / 离线）：打印告警并降级为转义文本
        if (!window.marked || typeof window.marked.parse !== "function") {
            console.warn("[archive] marked.js 未加载，正文降级为纯文本渲染");
            return escapeFallback(text);
        }

        // 解析可能因异常输入抛错：捕获后打印错误并降级，避免正文区白屏
        try {
            var html = window.marked.parse(text, { headerIds: false, mangle: false });

            // marked 默认透传原始 HTML，写入 innerHTML 前必须净化；
            // DOMPurify 缺失时绝不直接把未净化 HTML 注入，降级为转义文本
            if (window.DOMPurify && typeof window.DOMPurify.sanitize === "function") {
                return window.DOMPurify.sanitize(html);
            }
            console.warn("[archive] DOMPurify 未加载，正文降级为纯文本渲染");
            return escapeFallback(text);
        } catch (err) {
            console.error("[archive] Markdown 解析失败：", err);
            return escapeFallback(text);
        }
    }

    // 请求目标资源：用 arrayBuffer + TextDecoder 解码，确保 UTF-8 不乱码。
    // 状态码非 2xx 时抛错，交由调用方走「加载失败」分支。
    function fetchText(url) {
        return fetch(url)
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.arrayBuffer();
            })
            .then(function (buf) {
                return new TextDecoder("utf-8").decode(buf);
            });
    }

    // 解析日期字符串为时间戳；兼容 "YYYY/MM/DD" 与 "YYYY-MM-DD"（含混合分隔符）。
    // 用 UTC 避免夏令时导致一天出现 23/25 小时偏差；缺失/非法日期返回 NaN
    function toTimestamp(dateStr) {
        if (typeof dateStr !== "string") return NaN;
        const parts = dateStr.trim().split(/[-/]/).map(Number);
        if (parts.length !== 3 || parts.some(Number.isNaN)) return NaN;
        return Date.UTC(parts[0], parts[1] - 1, parts[2]);
    }

    // 取日期中的年份（YYYY）；兼容 "-" 与 "/" 分隔符，缺失/非法返回空串
    function toYear(dateStr) {
        if (typeof dateStr !== "string") return "";
        const match = dateStr.match(/^\d{4}/);
        return match ? match[0] : "";
    }

    // ========== 卡片展开 / 收起 ==========

    // 展开卡片：仅负责展开（收起只交给底部「收起内容」按钮）
    function expandCard(card) {
        // 已展开则不重复处理，直接返回，不做任何操作
        if (!card || card.classList.contains("expanded")) return;

        // 添加展开态，CSS 的 grid 0fr -> 1fr 过渡负责高度动画
        card.classList.add("expanded");
        card.setAttribute("aria-expanded", "true");

        const state = card._archiveState;
        // 已加载或加载中：无需再请求，直接返回
        if (state.loaded || state.loading) return;

        // 无 url（也无内嵌 body）：直接显示占位提示，不发起请求
        if (!state.url) {
            state.loaded = true;
            setBodyContent(card._bodyContent, TIP_EMPTY);
            return;
        }

        // 有真实 url：标记加载中，按需请求并渲染（后续再展开不会重复请求）
        state.loading = true;

        fetchText(state.url)
            .then(function (md) {
                state.loaded = true;
                state.loading = false;
                setBodyContent(card._bodyContent, renderBody(md));
            })
            .catch(function (err) {
                state.loaded = true;
                state.loading = false;
                console.error("[archive] 文章加载失败：", err);
                setBodyContent(card._bodyContent, TIP_ERROR);
            });
    }

    // 收起卡片：移除展开态并同步 aria，折叠动画结束后把卡片滚回视野中央
    function collapseCard(card) {
        // 仅展开态才执行收起，避免误触时反向展开
        if (!card || !card.classList.contains("expanded")) return;

        // 移除展开态，CSS 的 grid 1fr -> 0fr 过渡负责折叠动画
        card.classList.remove("expanded");
        card.setAttribute("aria-expanded", "false");

        // 等折叠动画（--duration-drawer: 0.3s）结束后，把卡片滚回视野中央
        setTimeout(function () {
            card.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 300);
    }

    // ========== DOM 构建 ==========

    // 年份节点（水平居中的年份包裹层）
    function createYearNode(year) {
        const wrap = create("div", "timeline-year-wrap");
        wrap.appendChild(create("div", "timeline-year", year));
        return wrap;
    }

    // 单条记录卡片：卡片本身可点击展开/收起，不再是 <a> 链接
    // marginTop：与全局上一篇文章按天数差计算的间距，由调用方传入
    function createRecord(record, side, marginTop) {
        // 记录节点：卡片 + 横向虚线 + 中轴圆点（side 决定左右，影响圆点落轴方向）
        const item = create("div", "timeline-item " + side);

        // 时间差间距：天数差越大间距越大，直接作为节点的上外边距
        if (marginTop > 0) {
            item.style.marginTop = marginTop + "px";
        }

        const card = create("div", "timeline-card");
        card.setAttribute("role", "button");
        card.setAttribute("tabindex", "0");
        card.setAttribute("aria-expanded", "false");

        // 头部：日期 / 标题 / 简述，默认始终可见
        const header = create("div", "card-header");
        header.appendChild(create("span", "timeline-date", record.date || ""));
        header.appendChild(create("p", "timeline-title", record.title || ""));
        header.appendChild(create("p", "timeline-desc", record.desc || ""));
        card.appendChild(header);

        // 正文：grid 折叠容器（0fr/1fr 过渡）> 内容层（overflow 裁剪）
        const body = create("div", "card-body-wrapper");
        const content = create("div", "card-body-content");
        body.appendChild(content);
        card.appendChild(body);

        // 正文来源优先级：内嵌 body > 按需 url > 占位提示
        const state = {
            loaded: false,
            loading: false,
            url: record.url && record.url !== "#" ? record.url : "",
            inline: String(record.body || "").trim()
        };

        if (state.inline) {
            // 内嵌 Markdown 已在数据里，直接解析，无需再发请求
            state.loaded = true;
            setBodyContent(content, renderBody(state.inline));
        } else if (state.url) {
            // 有真实 url：折叠时先挂加载占位，首次展开时才去请求
            setBodyContent(content, TIP_LOADING);
        } else {
            // 无正文也无 url：显示敬请期待
            state.loaded = true;
            setBodyContent(content, TIP_EMPTY);
        }

        card._archiveState = state;
        card._bodyContent = content;

        item.appendChild(card);
        // 横向虚线：连接卡片边缘与中轴圆点
        item.appendChild(create("div", "timeline-connector"));
        // 圆点：精确压在中轴线上
        item.appendChild(create("div", "timeline-dot"));

        return item;
    }

    // ========== 渲染 ==========

    // 渲染归档列表：按日期全局降序，在同一中轴线上左右交替排列
    function renderTimeline(items) {
        if (!App.pageBody) return;

        // 时间线容器放在单列区块内（timeline-block 标记该区块不做整体淡入，由卡片逐条入场）
        const block = create("section", "page-block page-block-single timeline-block");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline";
        body.appendChild(timeline);
        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);

        // 点击卡片主体仅展开（事件委托，一次绑定覆盖所有卡片）；收起交给底部按钮
        timeline.addEventListener("click", function (e) {
            // 收起按钮：阻止冒泡，单独走收起逻辑，避免触发外层卡片的展开
            const btn = e.target.closest(".btn-collapse");
            if (btn) {
                e.stopPropagation();
                collapseCard(btn.closest(".timeline-card"));
                return;
            }

            // 卡片主体：已展开时 expandCard 内部会直接 return，不做任何操作
            const card = e.target.closest(".timeline-card");
            if (!card) return;
            expandCard(card);
        });

        // 键盘可达：Enter / Space 触发展开（收起只交给底部按钮）
        timeline.addEventListener("keydown", function (e) {
            if (e.key !== "Enter" && e.key !== " ") return;

            // 收起按钮是原生 button，Enter/Space 会自动触发 click 事件，
            // 交给上面的 click 委托统一处理，避免此处重复展开
            if (e.target.closest(".btn-collapse")) return;

            const card = e.target.closest(".timeline-card");
            if (!card) return;

            e.preventDefault(); // 阻止空格滚动页面
            expandCard(card);
        });

        // 按日期降序（最新在前），不改动原数据
        const sorted = items.slice().sort(function (a, b) {
            return toTimestamp(b.date) - toTimestamp(a.date);
        });

        const DAY_MS = 24 * 60 * 60 * 1000; // 一天的毫秒数
        const BASE_GAP = 20;                // 基础间距（px）
        const GAP_PER_DAY = 2;              // 每相差一天增加的间距（px）
        const GAP_MAX = 100;                // 间距上限（px）

        let prevDate = null; // 全局上一篇文章的日期（时间差基准，跨年份会重置）
        let prevYear = null; // 上一篇文章的年份，用于在进入新年份时插入年份节点

        sorted.forEach(function (record, index) {
            const year = toYear(record.date); // 取 YYYY（兼容 - 与 / 分隔符）
            const current = toTimestamp(record.date);

            // 进入新年份：插入居中年份节点，并重置间距计算基准
            if (year !== prevYear) {
                timeline.appendChild(createYearNode(year));
                prevDate = null;
                prevYear = year;
            }

            // 与全局上一篇文章（无论左右）的天数差决定间距；新年份第一篇无基准
            let marginTop = 0;
            if (prevDate !== null) {
                const dayDiff = Math.round((prevDate - current) / DAY_MS);
                marginTop = Math.min(GAP_MAX, BASE_GAP + dayDiff * GAP_PER_DAY);
            }

            // 按全局索引奇偶左右交替，第一条固定右侧
            const side = index % 2 === 0 ? "right" : "left";

            timeline.appendChild(createRecord(record, side, marginTop));

            prevDate = current;
        });
    }

    // 空状态 / 加载失败：正文位置给出统一提示
    function renderEmpty() {
        if (!App.pageBody) return;
        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(create("p", "archive-empty", LIST_EMPTY));
    }

    // ========== 图片灯箱：点击正文图片全屏预览 ==========
    // 正文由 Markdown 动态渲染，无法给每张 <img> 单独绑定事件，
    // 因此统一在 document 上做事件委托；全屏层只创建一次并复用
    let lightbox = null;
    let lightboxImage = null;

    // 关闭灯箱：移除 .active 即隐藏（CSS 通过 opacity/visibility 过渡）
    function closeLightbox() {
        if (!lightbox) return;
        lightbox.classList.remove("active");
    }

    // 构建灯箱：深色遮罩 + 居中图片；点击遮罩或图片本身、按 Esc 均可关闭
    function buildLightbox() {
        lightbox = create("div", "image-lightbox");
        lightbox.setAttribute("role", "dialog");
        lightbox.setAttribute("aria-modal", "true");
        lightbox.setAttribute("aria-label", "图片全屏预览");

        lightboxImage = create("img", "image-lightbox-image");
        lightboxImage.decoding = "async";
        lightbox.appendChild(lightboxImage);

        // 点击遮罩或遮罩内的图片（图片点击会冒泡到这里）：关闭
        lightbox.addEventListener("click", function (event) {
            event.stopPropagation();
            event.preventDefault();
            closeLightbox();
        });

        // 按 Esc 关闭
        document.addEventListener("keydown", function (event) {
            if (event.key !== "Escape") return;
            if (!lightbox || !lightbox.classList.contains("active")) return;
            closeLightbox();
        });

        document.body.appendChild(lightbox);
    }

    // 打开灯箱：复用遮罩，替换图片源后显示
    function openLightbox(src, alt) {
        if (!lightbox) buildLightbox();

        lightboxImage.src = src;
        lightboxImage.alt = alt || "";
        lightbox.classList.add("active");
    }

    // 事件委托：拦截卡片正文（.card-body-content）内图片的点击
    document.addEventListener("click", function (event) {
        const target = event.target;

        // 仅处理 <img>，且必须位于 .card-body-content 容器内
        if (target.tagName !== "IMG") return;
        if (!target.closest(".card-body-content")) return;

        // 阻止冒泡与默认行为，避免触发外层卡片的展开/收起及链接跳转
        event.stopPropagation();
        event.preventDefault();

        openLightbox(target.src, target.alt);
    });

    // 骨架年份节点：与 .timeline-year 同尺寸的居中占位药丸
    function createSkeletonYear() {
        const wrap = create("div", "timeline-year-wrap");
        wrap.appendChild(window.Skeleton.block("skel-year"));
        return wrap;
    }

    // 构建一条骨架时间线记录：复用 .timeline-item/.timeline-connector/.timeline-dot 布局，
    // 卡片本体用 .skel-timeline-card（与 .timeline-card 同尺寸，但无交互）
    // marginTop：与真实时间线一致的上边距，由调用方按日期差计算后传入
    function createSkeletonRecord(side, marginTop) {
        const item = create("div", "timeline-item " + side + " skel-item");

        if (marginTop > 0) {
            item.style.marginTop = marginTop + "px";
        }

        const card = create("div", "skel-timeline-card");
        const header = create("div", "card-header");
        header.appendChild(window.Skeleton.block("skel-block-date"));
        header.appendChild(window.Skeleton.block("skel-block-title"));
        header.appendChild(window.Skeleton.block("skel-block-desc"));
        card.appendChild(header);
        item.appendChild(card);

        item.appendChild(create("div", "timeline-connector"));
        item.appendChild(create("div", "timeline-dot"));

        return item;
    }

    // 骨架占位结构：与真实归档数据的年份分布、条目数与日期间隔保持一致，
    // 让骨架屏与最终内容在布局上尽量接近，减少加载完成后的跳动
    const SKELETON_DATES = [
        "2026/12/06", "2026/12/03", "2026/11/28", "2026/11/18", "2026/06/15",
        "2025/12/31", "2025/12/20", "2025/08/15"
    ];

    // 数据返回前：渲染骨架时间线（减少动态 / 脚本缺失时直接跳过，等真实内容显示最终状态）
    function renderSkeleton() {
        if (!App.pageBody) return;
        if (!window.Skeleton || !window.Skeleton.supported) return;

        // 与真实渲染共用「单列 + timeline-block」结构，timeline-block 标记该区块不做整体淡入
        const block = create("section", "page-block page-block-single timeline-block");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline"; // 复用轴线与圆点定位变量
        body.appendChild(timeline);
        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);

        // 整个时间线盖一层扫光
        window.Skeleton.shine(timeline);

        // 复用与真实渲染相同的间距规则：基础 20px + 每日 2px，上限 100px
        const DAY_MS = 24 * 60 * 60 * 1000;
        const BASE_GAP = 20;
        const GAP_PER_DAY = 2;
        const GAP_MAX = 100;

        let prevDate = null;
        let prevYear = null;

        SKELETON_DATES.forEach(function (date, index) {
            const year = date.slice(0, 4);
            const current = toTimestamp(date);

            // 进入新年份：插入居中年份节点，并重置间距基准
            if (year !== prevYear) {
                timeline.appendChild(createSkeletonYear());
                prevDate = null;
                prevYear = year;
            }

            let marginTop = 0;
            if (prevDate !== null) {
                const dayDiff = Math.round((prevDate - current) / DAY_MS);
                marginTop = Math.min(GAP_MAX, BASE_GAP + dayDiff * GAP_PER_DAY);
            }

            // 按全局索引奇偶左右交替，与真实渲染一致
            const side = index % 2 === 0 ? "right" : "left";
            timeline.appendChild(createSkeletonRecord(side, marginTop));

            prevDate = current;
        });
    }

    // 首屏导语下方配图：图片链接为空时不显示，有链接时写入 <img> 并显示容器
    function renderHeroImage(archive) {
        const box = document.getElementById("pageHeroImage");
        const img = document.getElementById("pageHeroImg");
        if (!box || !img) return;

        const src = typeof archive.image === "string" ? archive.image.trim() : "";
        if (!src) {
            box.hidden = true;
            img.removeAttribute("src");
            return;
        }

        img.src = src;
        img.alt = "归档页配图";
        box.hidden = false;
    }

    // 归档页入口：自己 fetch 归档数据，渲染前显示骨架时间线
    App.register("archive", function renderArchive() {
        if (!App.pageBody) return;

        // 数据返回前：渲染骨架时间线（减少动态 / 脚本缺失时自动跳过）
        renderSkeleton();

        fetchText(DATA_URL)
            .then(JSON.parse)
            .then(function (data) {
                const archive = data && data.archive;
                const items = (archive && archive.items) || [];

                // 请求成功但列表为空：同样按「暂无归档」处理
                if (!items.length) {
                    renderEmpty();
                    return;
                }

                App.renderHead(archive);
                renderHeroImage(archive);
                renderTimeline(items);
            })
            .catch(function () {
                // 请求失败（网络错误 / 404 / JSON 解析失败）统一提示暂无归档
                renderEmpty();
            });
    });
})();