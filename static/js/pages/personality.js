/**
 * 人格测试页渲染与交互
 * 数据来自 data/personality.json：起始视图、24 道题目、8 种结果与 8 个维度
 * 计分逻辑与原站一致：点选累计维度分，最高分者为主结果，并列时随机打破
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // 运行期数据与状态
    let dims = [];
    let breeds = {};
    let quiz = [];

    let idx = 0;
    let score = {};
    let answers = {};
    let picked = null;

    // 视图与动态节点引用
    let views = {};
    let startBtn;
    let againBtn;
    let prevBtn;
    let prog;
    let barFill;
    let qLabel;
    let qTitle;
    let opts;
    let resName;
    let resTitle;
    let resDesc;
    let resTags;
    let chart;
    let pairLine;
    let buddyLine;
    let subCats;

    // 构建测试卡片：起始 / 答题 / 结果 三种视图
    function buildWidget() {
        const box = create("div", "quiz");

        // --- 起始视图 ---
        const start = create("div", "quiz-view quiz-start");
        start.appendChild(create("p", "label quiz-kicker", "CatTi · 八型人格"));
        start.appendChild(create("h2", "quiz-heading", "开始之前"));
        start.appendChild(create("p", "quiz-note", "共 " + quiz.length + " 题，选择最贴近你的选项，得出你的小猫人格。"));
        startBtn = create("button", "quiz-btn", "开始测试");
        startBtn.type = "button";
        start.appendChild(startBtn);
        box.appendChild(start);

        // --- 答题视图 ---
        const question = create("div", "quiz-view quiz-question");
        question.hidden = true;

        const topbar = create("div", "quiz-topbar");
        prevBtn = create("button", "quiz-prev", "←");
        prevBtn.type = "button";
        prog = create("span", "quiz-progress", "");
        topbar.appendChild(prevBtn);
        topbar.appendChild(prog);
        question.appendChild(topbar);

        const bar = create("div", "quiz-bar");
        barFill = create("span", "quiz-bar-fill");
        bar.appendChild(barFill);
        question.appendChild(bar);

        qLabel = create("p", "label quiz-qlabel", "");
        qTitle = create("h2", "quiz-qtitle", "");
        opts = create("div", "quiz-opts");
        question.appendChild(qLabel);
        question.appendChild(qTitle);
        question.appendChild(opts);
        box.appendChild(question);

        // --- 结果视图 ---
        const result = create("div", "quiz-view quiz-result");
        result.hidden = true;

        result.appendChild(create("p", "label quiz-rlabel", "你的结果"));
        resName = create("h2", "quiz-rname", "");
        resTitle = create("p", "quiz-rtitle", "");
        resDesc = create("p", "quiz-rdesc", "");
        result.appendChild(resName);
        result.appendChild(resTitle);
        result.appendChild(resDesc);

        resTags = create("div", "quiz-tags");
        result.appendChild(resTags);

        result.appendChild(create("p", "quiz-chart-title", "八型倾向"));
        chart = create("div", "quiz-chart");
        result.appendChild(chart);

        const pairs = create("div", "quiz-pairs");
        pairLine = create("p", "quiz-pair", "");
        buddyLine = create("p", "quiz-pair", "");
        pairs.appendChild(pairLine);
        pairs.appendChild(buddyLine);
        result.appendChild(pairs);

        subCats = create("div", "quiz-subs");
        subCats.hidden = true;
        result.appendChild(subCats);

        againBtn = create("button", "quiz-btn ghost", "重新测试");
        againBtn.type = "button";
        result.appendChild(againBtn);
        box.appendChild(result);

        views.start = start;
        views.question = question;
        views.result = result;

        startBtn.addEventListener("click", startQuiz);
        againBtn.addEventListener("click", startQuiz);
        prevBtn.addEventListener("click", goPrev);

        return box;
    }

    function show(name) {
        views.start.hidden = name !== "start";
        views.question.hidden = name !== "question";
        views.result.hidden = name !== "result";
    }

    function startQuiz() {
        score = {};
        answers = {};
        idx = 0;
        renderQuestion();
        show("question");
    }

    // 上一题：回退时撤销当前题与上一题已计入的分数
    function goPrev() {
        if (idx === 0) return;

        if (answers[idx]) {
            score[answers[idx]]--;
            delete answers[idx];
        }

        idx--;

        if (answers[idx]) {
            score[answers[idx]]--;
            delete answers[idx];
        }

        renderQuestion();
    }

    function renderQuestion() {
        const q = quiz[idx];

        prog.textContent = (idx + 1) + " / " + quiz.length;
        barFill.style.width = ((idx + 1) / quiz.length * 100) + "%";
        qLabel.textContent = q.label || "";
        qTitle.textContent = q.title || "";
        prevBtn.style.visibility = idx === 0 ? "hidden" : "visible";

        picked = null;
        opts.textContent = "";

        (q.opts || []).forEach(function (opt) {
            const text = opt[0];
            const key = opt[1];

            const btn = create("button", "quiz-opt", text);
            btn.type = "button";
            btn.addEventListener("click", function () {
                // 选择后锁定当前题，避免重复计分
                if (picked !== null) return;

                picked = key;
                answers[idx] = key;
                score[key] = (score[key] || 0) + 1;
                btn.classList.add("picked");

                window.setTimeout(function () {
                    idx++;

                    if (idx < quiz.length) {
                        renderQuestion();
                    } else {
                        renderResult();
                        show("result");
                    }
                }, 260);
            });

            opts.appendChild(btn);
        });
    }

    function renderResult() {
        // 维度分降序，并列时随机打破
        const sorted = Object.keys(score)
            .map(function (k) { return [k, score[k]]; })
            .sort(function (a, b) { return b[1] - a[1]; });

        if (sorted.length === 0) sorted.push(["golden", 0]);

        const top = sorted[0][1];
        const topCats = sorted
            .filter(function (item) { return item[1] === top; })
            .map(function (item) { return item[0]; });

        shuffle(topCats);

        const main = topCats[0];
        const extras = topCats.slice(1);

        const b = breeds[main];

        resName.textContent = b.n || "";
        resTitle.textContent = b.t || "";
        resDesc.textContent = b.d || "";

        resTags.textContent = "";
        (b.tags || []).forEach(function (tag) {
            resTags.appendChild(create("span", "quiz-tag", tag));
        });

        // 八型倾向柱状图：以最高分为满格
        const max = Math.max(1, sorted.reduce(function (m, item) {
            return Math.max(m, item[1]);
        }, 0));

        chart.textContent = "";
        dims.forEach(function (dim) {
            const key = dim[0];
            const label = dim[1];
            const value = score[key] || 0;

            const row = create("div", "dim-row");
            row.appendChild(create("span", "dim-label", label));

            const track = create("div", "dim-track");
            const fill = create("div", "dim-fill");
            fill.style.width = Math.round(value / max * 100) + "%";
            track.appendChild(fill);
            row.appendChild(track);

            row.appendChild(create("span", "dim-val", String(value)));
            chart.appendChild(row);
        });

        // 配对与友伴
        const pair = breeds[b.pair];
        const buddy = breeds[b.buddy];

        pairLine.textContent = "最佳配对小猫：" + (pair ? pair.n + " · " + pair.t + "（" + b.combo + "）" : "—");
        buddyLine.textContent = "最佳友伴小猫：" + (buddy ? buddy.n + " · " + buddy.t : "—");

        // 并列副人格
        subCats.textContent = "";
        if (extras.length > 0) {
            subCats.hidden = false;

            extras.forEach(function (key) {
                const e = breeds[key];
                if (!e) return;

                subCats.appendChild(create("p", "quiz-sub", "你身上还带点 " + e.n + " · " + e.t + " 的影子"));
            });
        } else {
            subCats.hidden = true;
        }
    }

    function shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const t = arr[i];
            arr[i] = arr[j];
            arr[j] = t;
        }
    }

    App.register("personality", function renderPersonality(data) {
        App.renderHead(data);

        dims = data.dims || [];
        breeds = data.breeds || {};
        quiz = data.quiz || [];

        App.pageBody.innerHTML = "";

        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        body.appendChild(buildWidget());
        block.appendChild(body);
        App.pageBody.appendChild(block);
    });
})();