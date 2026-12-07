/**
 * 归档页渲染
 * 数据来自 data/archive.json：按年份分组、左右交替的中心对称时间线
 * 结构：年份节点 .timeline-year-item > .timeline-year-node
 *       记录节点 .timeline-item.left/right > a.timeline-card + span.timeline-dot
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // ========== 常量 ==========
    const DAY_MS = 24 * 60 * 60 * 1000;

    const MARGIN_BASE = 40;       // 卡片基础 margin-top
    const MARGIN_EXTRA_MAX = 150; // 天数差带来的最大附加量
    const MARGIN_PER_DAY = 10;    // 每差一天增加的像素
    const MARGIN_FIRST = 16;      // 每年第一条的固定 margin-top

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

    // 单条记录节点（<a> 包裹内容 + 中间圆点）
    function createRecord(record, marginTop, side) {
        const item = create("div", "timeline-item " + side);
        item.style.marginTop = marginTop + "px";

        // 卡片主体
        const card = create("a", "timeline-card");
        card.href = record.url || "#";

        card.appendChild(create("span", "timeline-card-date", record.date || ""));
        card.appendChild(create("span", "timeline-card-title", record.title || ""));
        if (record.desc) {
            card.appendChild(create("span", "timeline-card-meta", record.desc));
        }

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
                // 新年第一条固定 16px
                marginTop = MARGIN_FIRST;
            } else {
                // 天数差越小间距越小：基础 40px + 每天 10px，附加量封顶 150px
                const dayDiff = Math.round((prevTime - time) / DAY_MS);
                const extra = Math.min(dayDiff * MARGIN_PER_DAY, MARGIN_EXTRA_MAX);
                marginTop = MARGIN_BASE + extra;
            }

            timeline.appendChild(createRecord(record, marginTop, isRight ? "right" : "left"));

            prevTime = time;
            isRight = !isRight;
        });
    });
})();