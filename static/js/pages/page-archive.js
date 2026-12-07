/**
 * 归档页渲染
 * 数据来自 data/archive.json：按年份分组、左右交替的中心对称时间线
 * 结构：年份节点 .timeline-year-item > .timeline-year-node
 *       记录节点 .timeline-item.left/right > .timeline-card + span.timeline-dot
 *       卡片内部 .card-header（日期/标题/简述） + .card-body（正文，默认隐藏）
 * 交互：点击 .timeline-card 原地展开/收起正文
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // ========== 常量 ==========
    const DAY_MS = 24 * 60 * 60 * 1000;

    const MARGIN_BASE = 26;       // 卡片基础 margin-top（同日/近 1 天）—— 40 → 26，收紧但仍留呼吸感
    const MARGIN_EXTRA_MAX = 80;  // 天数差带来的最大附加量 —— 150 → 80，压住长间隔的松散感
    const MARGIN_PER_DAY = 1;     // 每差一天增加的像素 —— 10 → 1，放缓增长斜率
    const MARGIN_FIRST = 18;      // 每年第一条的固定 margin-top —— 16 → 18，微调保证年份节点清晰

    // 展开 / 收起卡片正文
    function toggleCard(card) {
        // toggle 返回「类名是否仍存在」：移除 => 已展开
        const expanded = card.classList.toggle("expanded");
        card.setAttribute("aria-expanded", String(expanded));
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

        // 头部：日期 / 标题 / 简述，默认始终可见
        const header = create("div", "card-header");
        header.appendChild(create("span", "timeline-date", record.date || ""));
        header.appendChild(create("p", "timeline-title", record.title || ""));
        header.appendChild(create("p", "timeline-desc", record.desc || ""));
        card.appendChild(header);

        // 正文：默认隐藏（由 CSS 控制），点击展开；无 content 时注入灰色占位提示
        const body = create("div", "card-body");
        body.innerHTML = record.content
            ? record.content
            : '<p class="empty-tip">目前站长还没有写出完整文章，敬请期待</p>';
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
                // 每年第一条：紧贴年份标签，间距小于常规卡片间距，突出「年份 → 首篇」的归属关系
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