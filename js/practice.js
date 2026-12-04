/* Treino livre por seção / tipo de questão (#/practice) e Analytics separado (#/dashboard/practice) */
(function () {
  "use strict";

  const LS_PRACTICE = "n5sim.practice.v1";
  const LS_PSET = "n5sim.practiceset.v1";

  const GROUPS = [
    { id: "vocab", label: "Vocabulário", ja: "文字・語彙", types: ["kanji", "hyouki", "bunmyaku", "iikae"] },
    { id: "grammar", label: "Gramática", ja: "文法", types: ["bunpou1", "bunpou2", "bunshou"] },
    { id: "reading", label: "Compreensão de texto", ja: "読解", types: ["dokkai1", "dokkai2", "jouhou"] },
    { id: "listening", label: "Listening", ja: "聴解", types: ["kadai", "point", "hatsuwa", "sokuji"] }
  ];
  const TYPE_TO_GROUP = {};
  GROUPS.forEach((g) => g.types.forEach((t) => (TYPE_TO_GROUP[t] = g.id)));
  const GROUP_BY_ID = Object.fromEntries(GROUPS.map((g) => [g.id, g]));
  const ALL_TYPES = GROUPS.flatMap((g) => g.types);

  const getLS = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const setLS = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      if (k === LS_PRACTICE && window.N5Cloud) window.N5Cloud.scheduleSync();
    } catch (e) {}
  };
  const delLS = (k) => {
    try {
      localStorage.removeItem(k);
      if (k === LS_PRACTICE && window.N5Cloud) window.N5Cloud.scheduleSync();
    } catch (e) {}
  };

  function buildPool() {
    const { bankUnits, TYPES } = window.N5App;
    const list = [];
    bankUnits().forEach((u) => {
      const group = TYPE_TO_GROUP[u.type] || "vocab";
      const sec = TYPES[u.type] ? TYPES[u.type].sec : "vocab";
      u.questions.forEach((q, qi) => {
        list.push({
          key: `${u.id}#${qi}`,
          unitId: u.id,
          qi,
          type: u.type,
          group,
          sec,
          origin: u.origin || "oficial",
          passage: q.passage || u.passage || null,
          q
        });
      });
    });
    return list;
  }

  function questionStatsMap() {
    const sessions = getLS(LS_PRACTICE, []);
    const map = {};
    sessions.forEach((s) => {
      (s.items || []).forEach((it) => {
        const cur = (map[it.key] = map[it.key] || { t: 0, c: 0, lastOk: true });
        cur.t++;
        if (it.ok) cur.c++;
        cur.lastOk = !!it.ok;
      });
    });
    return map;
  }

  function pickNextItem(pool, askedKeys, orderMode) {
    const avail = pool.filter((it) => !askedKeys.has(it.key));
    const list = avail.length ? avail : pool;
    if (!list.length) return null;
    if (orderMode === "random") return list[Math.floor(Math.random() * list.length)];
    const stats = questionStatsMap();
    const weights = list.map((it) => {
      const s = stats[it.key];
      if (!s) return 3.2;
      const wrong = s.t - s.c;
      return Math.max(0.35, 1 + wrong * 1.4 - (s.lastOk ? 0.3 : -0.8));
    });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) {
      r -= weights[i];
      if (r <= 0) return list[i];
    }
    return list[list.length - 1];
  }

  function highlightBunshouTarget(passage, qStr, fmt, furi) {
    const m = /^\[(\d+)\]$/.exec(String(qStr || "").trim());
    const targetNum = m ? m[1] : null;
    let html = fmt(passage, { furi });
    if (targetNum) {
      const re = new RegExp(`<span class="numbox">${targetNum}</span>`, "g");
      html = html.replace(re, `<span class="numbox target" aria-label="lacuna ${targetNum}">${targetNum}</span>`);
    }
    return { html, targetNum };
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60), r = s % 60;
    return m ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
  }

  /* ---------- View: Setup + Sessão Sob Demanda ---------- */
  window.viewPractice = function (mount, el, preGroup) {
    const app = window.N5App;
    const { TYPES, TYPE_LABELS, SPEAKER, SPEAKER_PT, fmt, esc, icon, toast, settings, canShuffle, perm, playQuestion, TTS, AUDIO } = app;
    const poolAll = buildPool();

    const saved = Object.assign({ types: ["kanji", "bunpou1", "dokkai1", "kadai"], source: "mix", order: "smart" }, getLS(LS_PSET, {}));
    if (preGroup && GROUP_BY_ID[preGroup]) {
      saved.types = [...GROUP_BY_ID[preGroup].types];
      setLS(LS_PSET, saved);
    }
    const selected = new Set((saved.types || []).filter((t) => TYPES[t]));
    if (!selected.size) GROUPS[0].types.forEach((t) => selected.add(t));

    let source = saved.source === "oficial" ? "oficial" : "mix";
    let orderMode = saved.order === "random" ? "random" : "smart";

    function filteredPool() {
      return poolAll.filter((it) => selected.has(it.type) && (source !== "oficial" || it.origin === "oficial"));
    }

    function renderSetup() {
      const groupHTML = GROUPS.map((g) => {
        const chips = g.types.map((t) => {
          const cnt = poolAll.filter((it) => it.type === t && (source !== "oficial" || it.origin === "oficial")).length;
          const on = selected.has(t);
          return `<button type="button" class="ptype-chip ${on ? "on" : ""}" data-type="${t}" aria-pressed="${on}">${esc(TYPES[t].label)} <span class="cnt">${cnt}</span></button>`;
        }).join("");
        const allOn = g.types.every((t) => selected.has(t));
        const someOn = g.types.some((t) => selected.has(t));
        return `<div class="pgroup">
          <div class="pgroup-head">
            <label class="pgroup-check">
              <input type="checkbox" data-group="${g.id}" ${allOn ? "checked" : ""}>
              <span><b>${esc(g.label)}</b> <small class="muted" lang="ja">${esc(g.ja)}</small></span>
            </label>
            <span class="small muted" data-group-cnt="${g.id}">${g.types.filter((t) => selected.has(t)).length}/${g.types.length} tipos</span>
          </div>
          <div class="ptypes">${chips}</div>
        </div>`;
      }).join("");

      const availCount = filteredPool().length;
      const node = el(`<section>
        <div class="page-head">
          <h1 class="hand">Treino livre <span class="hl hl-mint">por seção</span></h1>
          <p>Escolha uma ou várias áreas, responda quantas questões quiser sob demanda, veja a explicação na hora e finalize quando desejar.</p>
        </div>
        <div class="sheet">
          <div class="row" style="margin-bottom:12px">
            <b>O que você quer praticar?</b>
            <span class="spacer"></span>
            <button type="button" class="btn sm ghost" id="selAll">Marcar tudo</button>
            <button type="button" class="btn sm ghost" id="selNone">Limpar</button>
          </div>
          <div class="pgroups">${groupHTML}</div>
          <div class="settings" style="padding:8px 0 0;margin-top:8px;border-top:1px solid var(--grid)">
            <div class="set">
              <div><b>Fonte das questões</b><span class="d">Escolha entre todas ou apenas questões oficiais do jlpt.jp.</span></div>
              <div class="seg">
                <label><input type="radio" name="psrc" value="mix" ${source === "mix" ? "checked" : ""}>Oficiais + originais</label>
                <label><input type="radio" name="psrc" value="oficial" ${source === "oficial" ? "checked" : ""}>Só oficiais</label>
              </div>
            </div>
            <div class="set">
              <div><b>Ordem de sorteio</b><span class="d">Inteligente prioriza questões inéditas e as que você errou antes.</span></div>
              <div class="seg">
                <label><input type="radio" name="pord" value="smart" ${orderMode === "smart" ? "checked" : ""}>Inteligente</label>
                <label><input type="radio" name="pord" value="random" ${orderMode === "random" ? "checked" : ""}>Aleatória</label>
              </div>
            </div>
          </div>
          <div class="row" style="margin-top:16px">
            <span class="pill print" id="availPill">${availCount} questões disponíveis</span>
            <span class="spacer"></span>
            <a class="btn ghost sm" href="#/dashboard/practice">${icon("chart")}Ver analytics do treino</a>
            <button type="button" class="btn primary" id="startPractice" ${availCount ? "" : "disabled"}>Começar treino ${icon("arrow")}</button>
          </div>
        </div>
      </section>`);

      function syncSetupUI() {
        GROUPS.forEach((g) => {
          const cb = node.querySelector(`input[data-group="${g.id}"]`);
          const someOn = g.types.some((t) => selected.has(t));
          const allOn = g.types.every((t) => selected.has(t));
          if (cb) {
            cb.checked = allOn;
            cb.indeterminate = someOn && !allOn;
          }
          const cntEl = node.querySelector(`[data-group-cnt="${g.id}"]`);
          if (cntEl) cntEl.textContent = `${g.types.filter((t) => selected.has(t)).length}/${g.types.length} tipos`;
        });
        node.querySelectorAll(".ptype-chip").forEach((b) => {
          const t = b.dataset.type;
          const on = selected.has(t);
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", on);
          const cnt = poolAll.filter((it) => it.type === t && (source !== "oficial" || it.origin === "oficial")).length;
          const cntSpan = b.querySelector(".cnt");
          if (cntSpan) cntSpan.textContent = cnt;
        });
        const avail = filteredPool().length;
        const pill = node.querySelector("#availPill");
        if (pill) pill.textContent = `${avail} questões disponíveis`;
        const startBtn = node.querySelector("#startPractice");
        if (startBtn) startBtn.disabled = !avail;
      }

      GROUPS.forEach((g) => {
        const cb = node.querySelector(`input[data-group="${g.id}"]`);
        const someOn = g.types.some((t) => selected.has(t));
        const allOn = g.types.every((t) => selected.has(t));
        if (cb) cb.indeterminate = someOn && !allOn;
        cb.onchange = () => {
          if (cb.checked) g.types.forEach((t) => selected.add(t));
          else g.types.forEach((t) => selected.delete(t));
          savePrefs();
          syncSetupUI();
        };
      });
      node.querySelectorAll(".ptype-chip").forEach((b) => {
        b.onclick = () => {
          const t = b.dataset.type;
          if (selected.has(t)) selected.delete(t); else selected.add(t);
          savePrefs();
          syncSetupUI();
        };
      });
      node.querySelector("#selAll").onclick = () => { ALL_TYPES.forEach((t) => selected.add(t)); savePrefs(); syncSetupUI(); };
      node.querySelector("#selNone").onclick = () => { selected.clear(); savePrefs(); syncSetupUI(); };
      node.querySelectorAll("input[name=psrc]").forEach((i) => i.onchange = () => { source = i.value; savePrefs(); syncSetupUI(); });
      node.querySelectorAll("input[name=pord]").forEach((i) => i.onchange = () => { orderMode = i.value; savePrefs(); });
      node.querySelector("#startPractice").onclick = () => {
        const pool = filteredPool();
        if (!pool.length) return toast("Selecione ao menos um tipo de questão.");
        startSession(pool);
      };
      mount(node);
    }

    function savePrefs() {
      setLS(LS_PSET, { types: [...selected], source, order: orderMode });
    }

    function startSession(pool) {
      const st = settings();
      const session = {
        startedAt: Date.now(),
        filters: { types: [...selected], source, order: orderMode },
        askedKeys: new Set(),
        items: [], // { item, answer, order, ok }
        cur: null,
        curOrder: null,
        selectedOpt: null,
        answered: false
      };

      const activeGroups = [...new Set([...selected].map((t) => GROUP_BY_ID[TYPE_TO_GROUP[t]].label))];
      const areaLabel = activeGroups.length === GROUPS.length ? "Todas as áreas" : activeGroups.join(" · ");

      function nextQuestion() {
        TTS.stop();
        AUDIO.stop();
        const item = pickNextItem(pool, session.askedKeys, orderMode);
        if (!item) return finishSession();
        session.askedKeys.add(item.key);
        session.cur = item;
        session.selectedOpt = null;
        session.answered = false;
        const fakeItem = { s: { listening: item.sec === "listening" }, q: item.q };
        session.curOrder = st.shuffle && canShuffle(fakeItem) ? perm(item.q.o.length) : item.q.o.map((_, i) => i);
        renderQuestion();
      }

      function renderQuestion() {
        const it = session.cur;
        const q = it.q;
        const L = it.sec === "listening";
        const furi = it.sec !== "vocab";
        const T = TYPES[it.type];
        const qNum = session.items.length + 1;
        const cCount = session.items.filter((x) => x.ok).length;
        const tCount = session.items.length;
        const pct = tCount ? Math.round((cCount / tCount) * 100) : 0;
        const official = it.origin === "oficial";

        const node = el(`<section>
          <div class="exam-head practice-head">
            <div class="row">
              <span class="pill print" style="font-variant-numeric:tabular-nums">Questão #${qNum}</span>
              <div class="sec-name">
                <b>${esc(areaLabel)}</b>
                <span id="pScore">${tCount ? `${cCount}/${tCount} acertos (${pct}%)` : "Responda para ver o resultado"}</span>
              </div>
              <span class="spacer"></span>
              <button class="btn sm primary" id="pFinish">${tCount ? "Finalizar" : "Sair"}</button>
            </div>
          </div>
          <div id="pBody"></div>
        </section>`);

        const body = node.querySelector("#pBody");
        const order = session.curOrder;
        const spokenOnly = L && (T.spoken || q.pic);

        let passageHTML = "";
        let promptExtra = "";
        if (it.passage) {
          if (it.type === "bunshou") {
            const hl = highlightBunshouTarget(it.passage, q.q, fmt, furi);
            passageHTML = `<div class="passage">${hl.html}</div>`;
            if (hl.targetNum) promptExtra = `Qual alternativa preenche a lacuna [${hl.targetNum}] no texto acima?`;
          } else {
            passageHTML = `<div class="passage">${fmt(it.passage, { furi })}</div>`;
          }
        }

        const qtextHTML = promptExtra
          ? esc(promptExtra)
          : (L
            ? (it.type === "sokuji" ? "Ouça a frase e as três respostas." : it.type === "hatsuwa" ? "Olhe a figura e ouça. O que a pessoa da seta (→) diz?" : "Ouça a pergunta e a conversa. Escolha a resposta.")
            : (/^\[\d+\]$/.test(q.q) ? "" : fmt(q.q, { furi, star: it.type === "bunpou2" })));

        const long = q.o.some((o) => o.replace(/\{[^}]*\}/g, "").length > 14);
        const optsHTML = spokenOnly
          ? `<div class="spoken-opts" role="group" aria-label="Alternativas">${order.map((oi, p) => `<button class="opt" data-o="${oi}" aria-pressed="false"><span class="n">${p + 1}</span></button>`).join("")}</div>`
          : `<div class="opts ${long ? "long" : ""}" role="group" aria-label="Alternativas">${order.map((oi, p) => `<button class="opt" data-o="${oi}" aria-pressed="false"><span class="n">${p + 1}</span><span lang="ja">${fmt(q.o[oi], { furi })}</span></button>`).join("")}</div>`;

        const card = el(`<div class="q">
          <div class="rq-top" style="padding-right:0;margin-bottom:10px">
            <span class="pill">${esc(GROUP_BY_ID[it.group].label)}</span>
            <span class="pill">${esc(T.label)}</span>
            <span class="pill ${official ? "print" : ""}">${official ? "oficial" : "original"}</span>
            <span class="src">${esc(q.src || "")}</span>
          </div>
          ${passageHTML}
          <div class="qhead"><span class="qnum">${qNum}</span><div class="qtext">${qtextHTML}</div></div>
          ${q.img ? `<img class="qimg" src="${q.img}" alt="figura da questão" style="max-width:${L ? 520 : 420}px">` : q.scene ? `<div class="scene">${esc(q.scene)}</div>` : ""}
          ${L ? `<div class="player" id="pl"><div class="wave"><i></i><i></i><i></i><i></i><i></i></div><div id="pst" class="small">Preparando áudio…</div><span class="spacer"></span><button type="button" class="btn sm" id="rep">${icon("replay")}Repetir</button><button type="button" class="btn sm ghost" id="stopA" aria-label="Parar áudio">${icon("stop")}</button></div>` : ""}
          <div id="pOptsWrap">${optsHTML}</div>
          <div class="row" id="pActions" style="margin-top:16px">
            <button type="button" class="btn ghost" id="pSkip">Pular</button>
            <button type="button" class="btn ghost" id="pDontKnow">Não sei</button>
            <span class="spacer"></span>
            <button type="button" class="btn primary" id="pSubmit" disabled>Responder</button>
          </div>
          <div id="pFeedback" aria-live="polite"></div>
        </div>`);

        body.appendChild(card);

        card.querySelectorAll(".opt").forEach((b) => {
          b.onclick = () => {
            if (session.answered) return;
            session.selectedOpt = +b.dataset.o;
            card.querySelectorAll(".opt").forEach((x) => { x.classList.toggle("sel", x === b); x.setAttribute("aria-pressed", x === b); });
            card.querySelector("#pSubmit").disabled = false;
          };
        });

        card.querySelector("#pSubmit").onclick = () => submitAnswer(session.selectedOpt);
        card.querySelector("#pDontKnow").onclick = () => submitAnswer(undefined);
        card.querySelector("#pSkip").onclick = () => nextQuestion();
        node.querySelector("#pFinish").onclick = () => {
          if (!session.items.length) return renderSetup();
          finishSession();
        };

        let audioStartT = null;
        if (L) {
          const pl = card.querySelector("#pl"), pst = card.querySelector("#pst");
          const fakePlay = { num: qNum, q };
          const runAudio = async () => {
            pl.classList.add("playing");
            const ok = await playQuestion(fakePlay, (t) => { if (pst) pst.textContent = t; });
            pl.classList.remove("playing");
            if (pst) pst.textContent = ok ? "Áudio terminado. Pode repetir se quiser." : "Áudio parado. Toque em Repetir.";
          };
          card.querySelector("#rep").onclick = runAudio;
          card.querySelector("#stopA").onclick = () => { clearTimeout(audioStartT); TTS.stop(); AUDIO.stop(); pl.classList.remove("playing"); if (pst) pst.textContent = "Áudio parado."; };
          if (!q.audio && !TTS.ready) TTS.load();
          audioStartT = setTimeout(runAudio, 250);
        }

        function submitAnswer(ans) {
          if (session.answered) return;
          session.answered = true;
          clearTimeout(audioStartT);
          TTS.stop();
          AUDIO.stop();
          const pl = card.querySelector("#pl"), pst = card.querySelector("#pst");
          if (pl) pl.classList.remove("playing");
          if (pst) pst.textContent = "Áudio parado. Toque em Repetir para ouvir de novo.";
          const ok = ans === q.a;
          session.items.push({ item: it, answer: ans, order, ok });

          const nc = session.items.filter((x) => x.ok).length;
          const nt = session.items.length;
          node.querySelector("#pScore").textContent = `${nc}/${nt} acertos (${Math.round((nc / nt) * 100)}%)`;
          node.querySelector("#pFinish").textContent = "Finalizar";

          card.querySelector("#pActions").remove();
          const optsHtmlRev = q.o.map((o, i) => {
            const cls = (i === q.a ? "correct " : i === ans ? "chosen-wrong " : "") + (i === ans ? "mine" : "");
            const tag = i === q.a ? `<span class="tag" style="color:var(--ok)">CORRETA</span>` : i === ans ? `<span class="tag" style="color:var(--bad)">SUA RESPOSTA</span>` : "";
            const mine = i === q.a && i === ans ? `<span class="tag" style="color:var(--ok)">· SUA</span>` : "";
            return `<div class="ropt ${cls}"><span class="n">${i + 1}</span><div><span lang="ja">${q.pic ? "Figura " + (i + 1) + " — " : ""}${fmt(o)}</span>${tag}${mine}<span class="why">${q.why && q.why[i] ? esc(q.why[i]) : ""}</span></div></div>`;
          }).join("");
          card.querySelector("#pOptsWrap").innerHTML = `<div class="ropts">${optsHtmlRev}</div>`;

          const lines = q.audio ? q.script : [["N", `${qNum}ばん。`]].concat(q.script || []);
          const transcript = L ? `<div class="transcript"><div class="t-head">Transcrição${official ? " oficial" : ""} · as falas destacadas contêm a resposta</div>${lines.map((l) => `<div class="line ${l[2] ? "ev" : ""}"><span class="sp" title="${SPEAKER_PT[l[0]]}" lang="ja">${SPEAKER[l[0]]}</span><span lang="ja">${fmt(l[1])}${l[2] ? '<span class="ev-tag">resposta</span>' : ""}</span></div>`).join("")}</div>` : "";

          const fb = card.querySelector("#pFeedback");
          fb.innerHTML = `
            <div class="verdict ${ok ? "ok" : "bad"}" style="margin-top:14px">${ok ? icon("check") + "Correto!" : ans === undefined ? icon("x") + "Sem resposta" : icon("x") + "Não foi dessa vez"}</div>
            <div class="explain">${q.tr ? `<div class="tr">“${esc(q.tr)}”</div>` : ""}<div><b>Por que a ${q.a + 1} é a correta:</b> ${esc(q.exp || "")}</div></div>
            ${transcript}
            <div class="row" style="margin-top:16px">
              <button type="button" class="btn" id="pEndNow">Finalizar treino</button>
              <span class="spacer"></span>
              <button type="button" class="btn primary" id="pNext">Próxima questão ${icon("arrow")}</button>
            </div>`;
          fb.querySelector("#pNext").onclick = nextQuestion;
          fb.querySelector("#pEndNow").onclick = finishSession;
        }

        mount(node);
      }

      function finishSession() {
        TTS.stop();
        AUDIO.stop();
        const total = session.items.length;
        if (!total) return renderSetup();
        const correct = session.items.filter((x) => x.ok).length;
        const pct = Math.round((correct / total) * 100);
        const durationSec = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));
        const byType = {}, byGroup = {};
        session.items.forEach((x) => {
          const t = x.item.type, g = x.item.group;
          byType[t] = byType[t] || { c: 0, t: 0 };
          byType[t].t++; if (x.ok) byType[t].c++;
          byGroup[g] = byGroup[g] || { c: 0, t: 0 };
          byGroup[g].t++; if (x.ok) byGroup[g].c++;
        });

        const rec = {
          id: "P" + Date.now().toString(36),
          date: new Date().toISOString(),
          durationSec,
          filters: session.filters,
          total,
          correct,
          pct,
          byType,
          byGroup,
          items: session.items.map((x) => ({
            key: x.item.key,
            unitId: x.item.unitId,
            qi: x.item.qi,
            type: x.item.type,
            group: x.item.group,
            sec: x.item.sec,
            answer: x.answer === undefined ? null : x.answer,
            correct: x.item.q.a,
            ok: x.ok
          }))
        };
        const all = getLS(LS_PRACTICE, []);
        all.push(rec);
        setLS(LS_PRACTICE, all);

        renderSummary(rec, session.items);
      }

      function renderSummary(rec, sessionItems) {
        const color = (p) => (p >= 60 ? "var(--ok)" : p >= 45 ? "var(--warn)" : "var(--bad)");
        const groupRows = Object.entries(rec.byGroup).map(([g, v]) => {
          const p = Math.round((v.c / v.t) * 100);
          return `<div class="item"><div class="top"><span><b>${esc(GROUP_BY_ID[g].label)}</b></span><span>${v.c}/${v.t} · ${p}%</span></div><div class="bar"><i style="width:${p}%;background:${color(p)}"></i></div></div>`;
        }).join("");
        const typeRows = Object.entries(rec.byType).map(([t, v]) => {
          const p = Math.round((v.c / v.t) * 100);
          return `<div class="item"><div class="top"><span>${esc(TYPE_LABELS[t] || t)}</span><span>${v.c}/${v.t} · ${p}%</span></div><div class="bar"><i style="width:${p}%;background:${color(p)}"></i></div></div>`;
        }).join("");
        const wrongCount = sessionItems.filter((x) => !x.ok).length;

        const node = el(`<section>
          <div class="result-head">
            <h1>Treino finalizado</h1>
            <div class="meta">${new Date(rec.date).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} · duração ${formatDuration(rec.durationSec)}</div>
          </div>
          <div class="sheet score-sheet">
            <div class="score-box">
              <span class="lbl">Aproveitamento</span>
              <div class="score-big">${rec.pct}<small>%</small></div>
              <div class="verdict ${rec.pct >= 60 ? "ok" : "bad"}">${rec.correct} de ${rec.total} acertos</div>
            </div>
            <div class="score-parts">
              <div class="kpi"><div class="label">Áreas praticadas</div><div class="val" style="font-size:1.125rem">${Object.keys(rec.byGroup).map((g) => GROUP_BY_ID[g].label).join(" · ")}</div><div class="sub">Sessão salva no analytics do treino livre</div></div>
              <div class="kpi"><div class="label">Tempo total</div><div class="val" style="font-size:1.125rem">${formatDuration(rec.durationSec)}</div><div class="sub">Média de ${formatDuration(rec.durationSec / rec.total)} por questão</div></div>
            </div>
          </div>
          <h2>Por área</h2><div class="sheet secbars">${groupRows}</div>
          <h2>Por tipo de questão</h2><div class="sheet secbars">${typeRows}</div>
          <h2>Revisão da sessão</h2>
          <div class="filters" id="pflt">
            <button data-f="all" class="on">Todas (${rec.total})</button>
            <button data-f="wrong">Erradas (${wrongCount})</button>
            <button data-f="right">Certas (${rec.correct})</button>
          </div>
          <div id="prev"></div>
          <div class="row" style="margin-top:24px">
            <a class="btn" href="#/dashboard/practice">${icon("chart")}Ver analytics do treino</a>
            <button class="btn primary" id="pAgain">${icon("shuffle")}Novo treino</button>
            <a class="btn ghost" href="#/">Início</a>
          </div>
        </section>`);

        const rev = node.querySelector("#prev");
        sessionItems.forEach((x, idx) => {
          const it = x.item, q = it.q, L = it.sec === "listening";
          const opts = q.o.map((o, i) => {
            const cls = (i === q.a ? "correct " : i === x.answer ? "chosen-wrong " : "") + (i === x.answer ? "mine" : "");
            return `<div class="ropt ${cls}"><span class="n">${i + 1}</span><div><span lang="ja">${q.pic ? "Figura " + (i + 1) + " — " : ""}${fmt(o)}</span><span class="why">${q.why && q.why[i] ? esc(q.why[i]) : ""}</span></div></div>`;
          }).join("");
          const c = el(`<div class="q rq ${x.ok ? "right" : "wrong"}" data-ok="${x.ok ? 1 : 0}">
            <span class="rq-mark" aria-hidden="true">${x.ok ? "◯" : "✕"}</span>
            <div class="rq-top"><span class="qnum" style="margin-top:0">${idx + 1}</span><span class="pill ${x.ok ? "ok" : "bad"}">${x.ok ? "Acertou" : "Errou"}</span><span class="pill">${esc(TYPE_LABELS[it.type] || it.type)}</span></div>
            ${it.passage ? `<details><summary>Ver texto</summary><div class="passage">${fmt(it.passage)}</div></details>` : ""}
            ${!L && !/^\[\d+\]$/.test(q.q) ? `<div class="qtext" style="margin:10px 0 0">${fmt(q.q, { star: it.type === "bunpou2" })}</div>` : ""}
            <div class="ropts">${opts}</div>
            <div class="explain">${q.tr ? `<div class="tr">“${esc(q.tr)}”</div>` : ""}<div><b>Explicação:</b> ${esc(q.exp || "")}</div></div>
          </div>`);
          rev.appendChild(c);
        });

        node.querySelectorAll("#pflt button").forEach((b) => b.onclick = () => {
          node.querySelectorAll("#pflt button").forEach((x) => x.classList.toggle("on", x === b));
          const f = b.dataset.f;
          rev.querySelectorAll(".rq").forEach((c) => {
            const ok = c.dataset.ok === "1";
            c.style.display = f === "all" || (f === "wrong" && !ok) || (f === "right" && ok) ? "" : "none";
          });
        });
        node.querySelector("#pAgain").onclick = () => renderSetup();
        mount(node);
      }

      nextQuestion();
    }

    renderSetup();
  };

  /* ---------- Analytics separado: Treino livre ---------- */
  window.renderPracticeAnalytics = function (box, el) {
    const { TYPE_LABELS, esc, icon, route } = window.N5App;
    const sessions = getLS(LS_PRACTICE, []).slice().sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));

    if (!sessions.length) {
      box.appendChild(el(`<div class="sheet empty">${icon("target")}<p>Nenhuma sessão de treino livre concluída ainda. Pratique questões isoladas de qualquer seção e veja sua evolução aqui.</p><a class="btn primary" href="#/practice">Começar treino livre</a></div>`));
      return;
    }

    const totalQ = sessions.reduce((s, x) => s + (x.total || 0), 0);
    const totalC = sessions.reduce((s, x) => s + (x.correct || 0), 0);
    const totalSec = sessions.reduce((s, x) => s + (x.durationSec || 0), 0);
    const overallPct = totalQ ? Math.round((totalC / totalQ) * 100) : 0;

    box.appendChild(el(`<div class="grid g4">
      <div class="sheet kpi"><div class="label">Sessões de treino</div><div class="val">${sessions.length}</div><div class="sub">treino livre sob demanda</div></div>
      <div class="sheet kpi"><div class="label">Questões respondidas</div><div class="val">${totalQ}</div><div class="sub">${totalC} acerto(s) no total</div></div>
      <div class="sheet kpi"><div class="label">Aproveitamento geral</div><div class="val">${overallPct}%</div><div class="sub">média entre todas as áreas</div></div>
      <div class="sheet kpi"><div class="label">Tempo praticado</div><div class="val">${formatDuration(totalSec)}</div><div class="sub">~${formatDuration(totalQ ? totalSec / totalQ : 0)}/questão</div></div>
    </div>`));

    // Desempenho por seção (com atalho para praticar)
    const groupAgg = {};
    GROUPS.forEach((g) => (groupAgg[g.id] = { c: 0, t: 0 }));
    sessions.forEach((s) => Object.entries(s.byGroup || {}).forEach(([g, v]) => {
      if (!groupAgg[g]) groupAgg[g] = { c: 0, t: 0 };
      groupAgg[g].c += v.c || 0;
      groupAgg[g].t += v.t || 0;
    }));
    const color = (p) => (p >= 60 ? "var(--ok)" : p >= 45 ? "var(--warn)" : "var(--bad)");
    const areaCards = GROUPS.map((g) => {
      const a = groupAgg[g.id];
      const p = a.t ? Math.round((a.c / a.t) * 100) : null;
      return `<div class="sheet area-card">
        <div class="row" style="margin-bottom:6px">
          <b>${esc(g.label)}</b>
          <span class="spacer"></span>
          <span class="small muted">${p === null ? "Sem dados" : `${a.c}/${a.t} · <b>${p}%</b>`}</span>
        </div>
        <div class="bar"><i style="width:${p === null ? 0 : p}%;background:${p === null ? "var(--grid)" : color(p)}"></i></div>
        <div class="row" style="margin-top:10px">
          <span class="small muted" lang="ja">${esc(g.ja)}</span>
          <span class="spacer"></span>
          <a class="btn sm" href="#/practice/${g.id}">Praticar</a>
        </div>
      </div>`;
    }).join("");
    box.appendChild(el(`<h2>Desempenho por seção</h2>`));
    box.appendChild(el(`<div class="area-grid">${areaCards}</div>`));

    // Gráfico de evolução por sessão
    box.appendChild(el(`<h2>Evolução por sessão</h2>`));
    const lc = el(`<div class="sheet"></div>`);
    box.appendChild(lc);
    practiceLineChart(lc, sessions, esc);

    // Barras por tipo de questão
    const typeAgg = {};
    sessions.forEach((s) => Object.entries(s.byType || {}).forEach(([k, v]) => {
      typeAgg[k] = typeAgg[k] || { c: 0, t: 0 };
      typeAgg[k].c += v.c || 0;
      typeAgg[k].t += v.t || 0;
    }));
    const rows = Object.keys(TYPE_LABELS).filter((k) => typeAgg[k]).map((k) => ({
      k, ...typeAgg[k], p: Math.round((typeAgg[k].c / typeAgg[k].t) * 100)
    })).sort((a, b) => a.p - b.p);

    if (rows.length) {
      box.appendChild(el(`<h2>Acertos por tipo de questão (Treino livre)</h2>`));
      const bc = el(`<div class="sheet secbars">${rows.map((r) => `<div class="item"><div class="top"><span>${esc(TYPE_LABELS[r.k])}</span><span>${r.c}/${r.t} · ${r.p}%</span></div><div class="bar"><i style="width:${r.p}%;background:${color(r.p)}"></i></div></div>`).join("")}</div>`);
      box.appendChild(bc);
    }

    // Histórico de sessões
    box.appendChild(el(`<h2>Histórico do treino livre</h2>`));
    const trs = sessions.slice().reverse().map((s) => {
      const areas = Object.keys(s.byGroup || {}).map((g) => (GROUP_BY_ID[g] ? GROUP_BY_ID[g].label : g)).join(", ");
      return `<tr>
        <td>${new Date(s.date).toLocaleDateString("pt-BR")} <span class="muted small">${new Date(s.date).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span></td>
        <td>${esc(areas || "—")}</td>
        <td>${s.correct}/${s.total}</td>
        <td><b>${s.pct}%</b></td>
        <td class="hide-sm">${formatDuration(s.durationSec)}</td>
        <td><button class="btn sm ghost" data-pdel="${s.id}" aria-label="Excluir sessão">${icon("x")}</button></td>
      </tr>`;
    }).join("");
    box.appendChild(el(`<div class="sheet" style="overflow-x:auto;padding:6px 10px"><table class="hist"><thead><tr><th>Data</th><th>Áreas</th><th>Acertos</th><th>%</th><th class="hide-sm">Tempo</th><th></th></tr></thead><tbody>${trs}</tbody></table></div>`));
    box.appendChild(el(`<div class="row" style="margin-top:16px"><a class="btn primary sm" href="#/practice">${icon("target")}Novo treino livre</a><span class="spacer"></span><button class="btn sm ghost" id="pClr">Apagar histórico do treino</button></div>`));

    box.querySelectorAll("[data-pdel]").forEach((b) => b.onclick = () => {
      if (!confirm("Excluir esta sessão de treino?")) return;
      const id = b.dataset.pdel;
      setLS(LS_PRACTICE, getLS(LS_PRACTICE, []).filter((x) => x.id !== id));
      window.N5Cloud && window.N5Cloud.recordDeletion("practice", id);
      route();
    });
    box.querySelector("#pClr").onclick = () => {
      if (!confirm("Apagar TODO o histórico do treino livre? Os simulados completos não serão afetados.")) return;
      getLS(LS_PRACTICE, []).forEach((x) => window.N5Cloud && window.N5Cloud.recordDeletion("practice", x.id));
      delLS(LS_PRACTICE);
      route();
    };
  };

  function practiceLineChart(box, sessions, esc) {
    const W = 860, H = 260, m = { l: 44, r: 30, t: 14, b: 34 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const n = sessions.length;
    const x = (i) => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = (v) => m.t + ih - (v / 100) * ih;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução do treino livre por sessão">`;
    [0, 25, 50, 75, 100].forEach((v) => {
      svg += `<line x1="${m.l}" x2="${m.l + iw}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)" stroke-width="1"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${v}%</text>`;
    });
    const step = Math.max(1, Math.ceil(n / 10));
    sessions.forEach((s, i) => {
      if (i % step === 0 || i === n - 1) svg += `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="var(--muted)">#${i + 1}</text>`;
    });
    if (n > 1) svg += `<polyline points="${sessions.map((s, i) => `${x(i)},${y(s.pct)}`).join(" ")}" fill="none" stroke="var(--c2)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    sessions.forEach((s, i) => {
      svg += `<circle cx="${x(i)}" cy="${y(s.pct)}" r="4.5" fill="var(--c2)" stroke="var(--sheet)" stroke-width="2"/>`;
    });
    svg += `<line id="pxh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--ink-2)" stroke-width="1" opacity="0"/>`;
    svg += `<rect id="phit" x="${m.l - 10}" y="${m.t}" width="${iw + 20}" height="${ih}" fill="transparent"/></svg>`;
    box.innerHTML = `<div class="chart">${svg}<div class="tip"></div></div>`;
    const chart = box.querySelector(".chart"), tip = box.querySelector(".tip"), hit = box.querySelector("#phit"), xh = box.querySelector("#pxh"), svgEl = box.querySelector("svg");
    const move = (ev) => {
      const r = svgEl.getBoundingClientRect();
      const sx = ((ev.clientX - r.left) / r.width) * W;
      let i = n === 1 ? 0 : Math.round(((sx - m.l) / iw) * (n - 1));
      i = Math.max(0, Math.min(n - 1, i));
      const s = sessions[i];
      const areas = Object.keys(s.byGroup || {}).map((g) => (GROUP_BY_ID[g] ? GROUP_BY_ID[g].label : g)).join(", ");
      xh.setAttribute("x1", x(i)); xh.setAttribute("x2", x(i)); xh.setAttribute("opacity", ".4");
      tip.innerHTML = `<b>Sessão #${i + 1}</b><br><span class="muted">${new Date(s.date).toLocaleString("pt-BR")}</span><div>${esc(areas)}</div><div><b>${s.correct}/${s.total} (${s.pct}%)</b></div>`;
      const px = (x(i) / W) * r.width;
      tip.style.opacity = 1;
      tip.style.left = Math.min(r.width - 180, Math.max(0, px + 12)) + "px";
      tip.style.top = "10px";
    };
    hit.addEventListener("mousemove", move);
    hit.addEventListener("mouseleave", () => { tip.style.opacity = 0; xh.setAttribute("opacity", 0); });
    chart.addEventListener("touchstart", (e) => move(e.touches[0]), { passive: true });
  }

  window.N5Practice = {
    cleanup() {
      if (window.N5App && window.N5App.TTS) window.N5App.TTS.stop();
    }
  };
})();
