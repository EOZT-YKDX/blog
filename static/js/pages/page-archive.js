/**
 * 归档页渲染
 * 数据来自 data/archive.json：按年份分组、左右交替的中心对称时间线
 *
 * 结构：
 *   年份节点 .timeline-year-item > .timeline-year-node
 *   记录节点 .timeline-item.left/right > .timeline-card + span.timeline-dot
 *   卡片内部 .card-header（日期/标题/简述，默认可见）
 *             + .card-body（正文区域，默认隐藏）
 *
 * 交互：点击 .timeline-card 原地展开/收起（手风琴，无弹窗）。
 *       展开时按需异步加载正文：
 *         - url 为 "#" 或空  -> 显示「目前站长还没留下完整文章，敬请期待」
 *         - url 为真实链接   -> fetch 拉取目标资源：
 *              · HTML 页面用 DOMParser 提取 <article>/<main> 渲染
 *              · 纯文本等非 HTML 内容按纯文本安全渲染（保留换行）
 *         - 请求失败        -> 显示「文章加载失败，请稍后再试」
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // ========== 常量 ==========
    const DAY_MS = 24 * 60 * 60 * 1000;

    const MARGIN_BASE = 26;       // 卡片基础 margin-top（同日/近 1 天）
    const MARGIN_EXTRA_MAX = 80;  // 天数差带来的最大附加量
    const MARGIN_PER_DAY = 1;     // 每差一天增加的像素
    const MARGIN_FIRST = 18;      // 每年第一条的固定 margin-top

    // 正文区域的三种提示文案（集中管理，便于后续统一调整）
    const TIP_EMPTY   = '<p class="empty-tip">目前站长还没留下完整文章，敬请期待</p>';
    const TIP_LOADING = '<p class="loading-tip">加载中...</p>';
    const TIP_ERROR   = '<p class="error-tip">文章加载失败，请稍后再试</p>';

    // ========== 正文加载 ==========

    // 判断 url 是否为「真实链接」：非空、且不是占位符 "#"
    function isRealUrl(url) {
        return !!url && url.trim() !== "#";
    }

    // 请求目标资源；状态码非 2xx 时抛错，交由调用方走「加载失败」分支。
    // 同时返回正文文本与「是否为 HTML」标记，
    // 用于区分「HTML 页面（需提取 <article>/<main>）」与「纯文本（直接渲染）」。
    function fetchHtml(url) {
        return fetch(url).then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            const type = (res.headers.get("content-type") || "").toLowerCase();
            return res.text().then(function (text) {
                return { text: text, isHtml: type.indexOf("text/html") !== -1 };
            });
        });
    }

    // 解析 HTML，提取 <article> 或 <main> 的 innerHTML，
    // 避免把全站的导航栏、页脚一并引入卡片。
    // 优先取 <article>（语义上更贴近「文章正文」），没有则退而求其次用 <main>。
    function extractArticle(html) {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const article = doc.querySelector("article");
        const main = doc.querySelector("main");
        const root = article || main;
        return root ? root.innerHTML.trim() : "";
    }

    // 纯文本等非 HTML 内容：用 textContent 渲染（天然转义，避免注入标签），
    // 配合 .plain-text 的 white-space 保留换行
    function renderPlainText(body, text) {
        body.innerHTML = "";
        body.appendChild(create("p", "plain-text", text));
    }

    // 展开卡片时按需加载正文
    function loadBody(card) {
        const body = card.querySelector(".card-body");
        if (!body) return;

        const url = card.dataset.url || "";

        // 1. 先清空正文区域，显示「加载中...」
        body.innerHTML = TIP_LOADING;

        // 2. 无真实链接：直接替换为占位提示，无需请求
        if (!isRealUrl(url)) {
            body.innerHTML = TIP_EMPTY;
            return;
        }

        // 3. 有真实链接：异步请求 -> 解析 -> 渲染
        fetchHtml(url)
            .then(function (result) {
                if (result.isHtml) {
                    // HTML 页面：提取 <article>/<main> 正文，避免引入导航/页脚
                    const content = extractArticle(result.text);
                    // 提取结果为空（例如页面还没有 <article>/<main>）时，
                    // 兜底显示占位提示，避免出现一个空白的正文区。
                    body.innerHTML = content || TIP_EMPTY;
                } else {
                    // 纯文本等非 HTML 内容：直接按纯文本渲染
                    renderPlainText(body, result.text);
                }
            })
            .catch(function () {
                // 网络错误 / 404 / 跨域等，统一提示加载失败
                body.innerHTML = TIP_ERROR;
            });
    }

    // 展开 / 收起卡片正文
    function toggleCard(card) {
        // classList.toggle 返回「类名是否仍存在」：true => 刚展开，false => 刚收起
        const expanded = card.classList.toggle("expanded");
        card.setAttribute("aria-expanded", String(expanded));

        // 仅在展开时触发加载；收起时无需重新请求
        if (expanded) {
            loadBody(card);
        }
    }

    // 解析 YYYY/MM/DD 为时间戳；用 UTC 避免夏令时导致一天出现 23/25 小时偏差
    function toTimestamp(dateStr) {
        const parts = dateStr.split("/").map(Number);
        return Date.UTC(parts[0], parts[1] - 1, parts[2]);
    }

    // ========== DOM 构建 ==========

    // 年份节点
    function createYearNode(year) {
        const yearItem = create("div", "timeline-year-item");
        yearItem.appendChild(create("span", "timeline-year-node", year));
        return yearItem;
    }

    // 单条记录节点（卡片 + 中间圆点）
    function createRecord(record, marginTop, side) {
        const item = create("div", "timeline-item " + side);
        item.style.marginTop = marginTop + "px";

        // 卡片主体：可点击展开/收起，不再是 <a> 链接
        const card = create("div", "timeline-card");
        card.setAttribute("role", "button");
        card.setAttribute("tabindex", "0");
        card.setAttribute("aria-expanded", "false");
        // 把正文地址挂在 data-url 上，展开时按需加载
        card.dataset.url = record.url || "#";

        // 头部：日期 / 标题 / 简述，默认始终可见
        const header = create("div", "card-header");
        header.appendChild(create("span", "timeline-date", record.date || ""));
        header.appendChild(create("p", "timeline-title", record.title || ""));
        header.appendChild(create("p", "timeline-desc", record.desc || ""));
        card.appendChild(header);

        // 正文区域：默认隐藏（由 CSS 控制），展开时才按需填充内容
        const body = create("div", "card-body");
        card.appendChild(body);

        // 中间圆点（绝对定位，不参与 flex 布局）
        item.appendChild(card);
        item.appendChild(create("span", "timeline-dot"));
        return item;
    }

    // ========== 渲染 ==========
    App.register("archive", function renderArchive(archive) {
        if (!archive || !App.pageBody) return;

        App.renderHead(archive);

        // 时间线容器放在单列区块内
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline";
        body.appendChild(timeline);
        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);

        // 点击卡片原地展开/收起正文（事件委托，一次绑定覆盖所有卡片）
        timeline.addEventListener("click", function (e) {
            const card = e.target.closest(".timeline-card");
            if (!card) return;
            toggleCard(card);
        });

        // 键盘可达：Enter / Space 触发展开收起
        timeline.addEventListener("keydown", function (e) {
            if (e.key !== "Enter" && e.key !== " ") return;

            const card = e.target.closest(".timeline-card");
            if (!card) return;

            e.preventDefault(); // 阻止空格滚动页面
            toggleCard(card);
        });

        // 按日期降序（最新在前），不改动原数据
        const items = (archive.items || []).slice().sort(function (a, b) {
            return toTimestamp(b.date) - toTimestamp(a.date);
        });

        // 无数据：给出空状态提示
        if (!items.length) {
            timeline.appendChild(create("p", "archive-empty", "暂无归档"));
            return;
        }

        let currentYear = null; // 当前遍历到的年份
        let prevTime = null;    // 上一条记录的日期时间戳（用于算天数差）
        let isRight = true;     // 左右交替索引：true -> .right，false -> .left

        items.forEach(function (record) {
            const time = toTimestamp(record.date);
            const year = record.date.slice(0, 4); // 取 YYYY

            // 年份变化：插入年份节点，重置左右交替与前置时间戳
            if (year !== currentYear) {
                timeline.appendChild(createYearNode(year));
                currentYear = year;
                isRight = true;   // 每年第一条固定为 .right
                prevTime = null;  // 重置前置时间戳，第一条不参与天数差计算
            }

            // 计算 margin-top
            let marginTop;
            if (prevTime === null) {
                // 每年第一条：紧贴年份标签，间距小于常规卡片间距
                marginTop = MARGIN_FIRST;
            } else {
                // 间距随天数差线性增长：基础 26px + 每天 1px，附加量封顶 80px
                const dayDiff = Math.max(0, Math.round((prevTime - time) / DAY_MS));
                const extra = Math.min(dayDiff * MARGIN_PER_DAY, MARGIN_EXTRA_MAX);
                marginTop = MARGIN_BASE + extra;
            }

            timeline.appendChild(createRecord(record, marginTop, isRight ? "right" : "left"));

            prevTime = time;
            isRight = !isRight;
        });
    });
})();