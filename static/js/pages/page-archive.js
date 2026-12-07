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

    // ========== 正文解析 ==========

    // 转义 HTML 特殊字符，防止文章内容注入标签
    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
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

    // 行内 Markdown 语法：**加粗**、*斜体*、`行内代码`（先转义，避免注入）
    function inlineMarkdown(text) {
        return escapeHtml(text)
            .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
            .replace(/\*([^*]+)\*/g, "<em>$1</em>")
            .replace(/`([^`]+)`/g, "<code>$1</code>");
    }

    // 将基础 Markdown 转换为 HTML（轻量正则实现，未引入 marked.js）。
    // 规则：# -> <h2>、## -> <h3>…（正文标题从 h2 起，h1 留给页面标题）
    //       **加粗** -> <strong>，换行统一替换为 <br>
    function markdownToHtml(md) {
        // 先剥离开头的 YAML Frontmatter（--- 包裹的元信息），避免被当成正文渲染
        const text = String(md)
            .replace(/^\uFEFF/, "")                     // 去掉可能的 BOM
            .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");

        const lines = text.replace(/\r\n?/g, "\n").split("\n");
        const out = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            const heading = line.match(/^(#{1,6})\s+(.+)$/);
            if (heading) {
                const level = Math.min(heading[1].length + 1, 6);
                out.push("<h" + level + ">" + inlineMarkdown(heading[2]) + "</h" + level + ">");
            } else {
                out.push(inlineMarkdown(line));
            }
        }

        return out.join("<br>");
    }

    // 解析 YYYY/MM/DD 为时间戳；用 UTC 避免夏令时导致一天出现 23/25 小时偏差
    function toTimestamp(dateStr) {
        const parts = dateStr.split("/").map(Number);
        return Date.UTC(parts[0], parts[1] - 1, parts[2]);
    }

    // ========== 卡片展开 / 收起 ==========

    // 切换展开态，并在首次展开时按需请求正文
    function toggleCard(card) {
        // classList.toggle 返回「类名是否仍存在」：true => 刚展开，false => 刚收起
        const expanded = card.classList.toggle("expanded");
        card.setAttribute("aria-expanded", String(expanded));

        const state = card._archiveState;
        // 收起、或已加载、或加载中：无需任何动作，直接返回
        if (!expanded || state.loaded || state.loading) return;

        // 无 url（也无内嵌 body）：直接显示占位提示，不发起请求
        if (!state.url) {
            state.loaded = true;
            card._bodyContent.innerHTML = TIP_EMPTY;
            return;
        }

        // 有真实 url：标记加载中，按需请求并渲染（后续再展开不会重复请求）
        state.loading = true;

        fetchText(state.url)
            .then(function (md) {
                state.loaded = true;
                state.loading = false;
                card._bodyContent.innerHTML = markdownToHtml(md);
            })
            .catch(function () {
                state.loaded = true;
                state.loading = false;
                card._bodyContent.innerHTML = TIP_ERROR;
            });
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
            content.innerHTML = markdownToHtml(state.inline);
        } else if (state.url) {
            // 有真实 url：折叠时先挂加载占位，首次展开时才去请求
            content.innerHTML = TIP_LOADING;
        } else {
            // 无正文也无 url：显示敬请期待
            state.loaded = true;
            content.innerHTML = TIP_EMPTY;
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
            const year = record.date.slice(0, 4); // 取 YYYY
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

    // 构建一条骨架时间线记录：复用 .timeline-item/.timeline-connector/.timeline-dot 布局，
    // 卡片本体用 .skel-timeline-card（与 .timeline-card 同尺寸，但无交互）
    function createSkeletonRecord(side) {
        const item = create("div", "timeline-item " + side + " skel-item");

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

    // 数据返回前：渲染骨架时间线（减少动态 / 脚本缺失时直接跳过，等真实内容显示最终状态）
    function renderSkeleton() {
        if (!App.pageBody) return;
        if (!window.Skeleton || !window.Skeleton.supported) return;

        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline"; // 复用轴线与圆点定位变量
        body.appendChild(timeline);
        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);

        // 整个时间线盖一层扫光
        window.Skeleton.shine(timeline);

        // 三条占位记录：左右交替，与真实卡片布局一致
        for (let i = 0; i < 3; i++) {
            const side = i % 2 === 0 ? "right" : "left";
            timeline.appendChild(createSkeletonRecord(side));
        }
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
                renderTimeline(items);
            })
            .catch(function () {
                // 请求失败（网络错误 / 404 / JSON 解析失败）统一提示暂无归档
                renderEmpty();
            });
    });
})();