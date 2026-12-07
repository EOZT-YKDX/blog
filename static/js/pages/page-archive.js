/**
 * 归档页渲染
 * 页面加载时通过 fetch 请求 data/archive.json 动态获取归档列表，
 * 按年份分组、拆成左右两列独立瀑布流，中央垂直轴线对称排布。
 *
 * 结构：
 *   时间线容器 #archive-timeline（grid 两列，::before 为中央轴线）
 *     左列 #col-left.timeline-col.left
 *     右列 #col-right.timeline-col.right
 *   每列内部：
 *     年份节点 .timeline-year-item > .timeline-year-node
 *     记录节点 .timeline-item > .timeline-card + span.timeline-dot
 *   卡片内部：
 *     .card-header（日期/标题/简述，始终可见）
 *     .card-body（grid 折叠容器）> .card-body-inner（overflow 裁剪）
 *       > .card-body-content（正文内容，默认收起）
 *
 * 数据流程：
 *   1. 初始化：fetch data/archive.json -> 数据返回前显示「正在加载归档数据...」
 *             -> 请求失败或列表为空显示「暂时还没有任何归档记录」
 *   2. 分配：按日期降序后，交替放入右列（最新）与左列，两列独立计算间距，
 *            某一侧卡片展开只会推动同列下方卡片，另一列完全不受影响
 *   3. 展开：点击卡片通过 grid-template-rows 过渡平滑展开 .card-body；
 *            正文优先用内嵌 body 字段，其次按需请求 url（GitHub Markdown），
 *            两者都为空时显示「敬请期待」占位提示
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

    // 归档数据地址（相对站点根，与其它页面 data/*.json 保持一致）
    const DATA_URL = "./data/archive.json";

    // 列表级提示文案
    const LIST_LOADING = "正在加载归档数据...";
    const LIST_EMPTY   = "暂时还没有任何归档记录";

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
        // 仅在「尚未加载过、且未在加载中」时发起请求，避免重复加载
        if (expanded && !state.loaded && !state.loading) {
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
    }

    // ========== DOM 构建 ==========

    // 年份节点（列内分割标签）
    function createYearNode(year) {
        const yearItem = create("div", "timeline-year-item");
        yearItem.appendChild(create("span", "timeline-year-node", year));
        return yearItem;
    }

    // 单条记录节点（卡片 + 中间圆点）
    function createRecord(record, marginTop) {
        const item = create("div", "timeline-item");
        item.style.marginTop = marginTop + "px";

        // 卡片主体：可点击展开/收起，不再是 <a> 链接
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

        // 正文：grid 折叠容器（0fr/1fr 过渡）+ overflow 裁剪层 + 内容层
        const body = create("div", "card-body");
        const inner = create("div", "card-body-inner");
        const content = create("div", "card-body-content");
        inner.appendChild(content);
        body.appendChild(inner);
        card.appendChild(body);

        // 中间圆点（绝对定位，不参与列内 flex 布局）
        item.appendChild(card);
        item.appendChild(create("span", "timeline-dot"));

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

        return item;
    }

    // ========== 渲染 ==========

    // 向单个列容器渲染记录：独立维护年份与上一记录时间戳，动态计算间距
    function renderColumn(col, items) {
        let currentYear = null; // 该列当前遍历到的年份
        let prevTime = null;    // 该列上一条记录的日期时间戳（用于算天数差）

        items.forEach(function (record) {
            const time = toTimestamp(record.date);
            const year = record.date.slice(0, 4); // 取 YYYY

            // 年份变化：插入年份标签，重置前置时间戳
            if (year !== currentYear) {
                col.appendChild(createYearNode(year));
                currentYear = year;
                prevTime = null;
            }

            // 计算该列内部的 margin-top（只参考同列上一条记录）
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

            col.appendChild(createRecord(record, marginTop));

            prevTime = time;
        });
    }

    // 渲染时间线列表：拆成左右两列独立瀑布流
    function renderTimeline(items) {
        if (!App.pageBody) return;

        // 时间线容器放在单列区块内
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline";

        // 两列独立容器，中轴线由 CSS ::before 固定在两列正中间
        const colLeft = create("div", "timeline-col left");
        colLeft.id = "col-left";
        const colRight = create("div", "timeline-col right");
        colRight.id = "col-right";

        timeline.appendChild(colLeft);
        timeline.appendChild(colRight);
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

        // 交替分配：偶数索引（最新一条）进右列，奇数索引进左列
        const leftItems = [];
        const rightItems = [];
        sorted.forEach(function (record, index) {
            if (index % 2 === 0) rightItems.push(record);
            else leftItems.push(record);
        });

        renderColumn(colLeft, leftItems);
        renderColumn(colRight, rightItems);
    }

    // 空状态 / 加载失败：正文位置给出统一提示
    function renderEmpty() {
        if (!App.pageBody) return;
        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(create("p", "archive-empty", LIST_EMPTY));
    }

    // 归档页入口：自己 fetch 归档数据，渲染前显示加载提示
    App.register("archive", function renderArchive() {
        if (!App.pageBody) return;

        // 数据返回前：先显示加载提示
        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(create("p", "loading-tip", LIST_LOADING));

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