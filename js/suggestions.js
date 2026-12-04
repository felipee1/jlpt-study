/* Mural de sugestões de funcionalidades (#/suggestions)
   Usa Firebase Auth (Google) + Cloud Firestore via window.N5Cloud. */
(function () {
  "use strict";

  const CATEGORIES = {
    feature: "Nova funcionalidade",
    content: "Conteúdo / Questões",
    ui: "Interface / Mobile",
    bug: "Correção de bug",
    other: "Outro"
  };

  const STATUS = {
    nova: { label: "Nova", cls: "print" },
    analise: { label: "Em análise", cls: "warn" },
    planejada: { label: "Planejada", cls: "warn" },
    implementada: { label: "Implementada", cls: "ok" }
  };

  window.viewSuggestions = function (mount, el) {
    const { esc, icon, toast } = window.N5App;
    const cloud = window.N5Cloud;
    const cs = cloud ? cloud.getState() : { configured: false, user: null };

    let filterCat = "all";
    let sortMode = "votes"; // votes | recent
    let items = [];
    let loading = cs.configured;
    let loadError = false;

    const node = el(`<section>
      <div class="page-head">
        <h1 class="hand">Sugestões <span class="hl hl-peach">da comunidade</span></h1>
        <p>Sentiu falta de alguma funcionalidade, tipo de treino ou melhoria? Envie sua ideia e vote nas sugestões da comunidade.</p>
      </div>
      <div id="sugAuthArea"></div>
      <div id="sugListArea" style="margin-top:24px"></div>
    </section>`);

    function renderAuthArea() {
      const box = node.querySelector("#sugAuthArea");
      if (!cs.configured) {
        box.innerHTML = `<div class="sheet">
          <h3>Firebase ainda não configurado</h3>
          <p class="muted" style="margin-top:6px">O mural de sugestões salva e compartilha ideias usando o <b>Firebase (Auth Google + Cloud Firestore)</b>.</p>
          <div class="notice-box">Para ativar esta seção, configure as chaves em <code>js/firebase-config.js</code> seguindo o guia em <code>FIREBASE_SETUP.md</code>.</div>
        </div>`;
        return;
      }
      if (!cs.user) {
        box.innerHTML = `<div class="sheet">
          <div class="row">
            <div>
              <h3>Envie sua sugestão</h3>
              <div class="muted small" style="margin-top:4px">Entre com sua conta Google para enviar novas sugestões e votar nas ideias abaixo.</div>
            </div>
            <span class="spacer"></span>
            <button type="button" class="btn primary" id="sugLogin">${icon("user")}Entrar com Google</button>
          </div>
        </div>`;
        box.querySelector("#sugLogin").onclick = () => cloud.signInGoogle();
        return;
      }

      box.innerHTML = `<form class="sheet sug-form" id="sugForm">
        <div class="row" style="margin-bottom:10px">
          <h3 style="margin:0">Enviar nova sugestão</h3>
          <span class="spacer"></span>
          <span class="small muted">Publicando como <b>${esc(cs.user.displayName)}</b></span>
        </div>
        <div class="sug-grid">
          <label class="vfield" style="margin:0">
            <span>Título curto</span>
            <input id="sugTitle" type="text" maxlength="120" minlength="3" required placeholder="Ex.: Modo de revisão só das questões erradas">
          </label>
          <label class="vfield" style="margin:0">
            <span>Categoria</span>
            <select id="sugCat">
              ${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}
            </select>
          </label>
        </div>
        <label class="vfield" style="margin:12px 0 8px">
          <span>Descrição</span>
          <textarea id="sugDesc" rows="3" maxlength="1000" minlength="5" required placeholder="Explique como isso ajudaria nos seus estudos no Painappuru Sensei…"></textarea>
        </label>
        <div class="row">
          <span class="small muted" id="sugChar">0 / 1000</span>
          <span class="spacer"></span>
          <button type="submit" class="btn primary" id="sugSubmit">${icon("bulb")}Enviar sugestão</button>
        </div>
      </form>`;

      const desc = box.querySelector("#sugDesc");
      const ch = box.querySelector("#sugChar");
      desc.addEventListener("input", () => { ch.textContent = `${desc.value.length} / 1000`; });

      box.querySelector("#sugForm").onsubmit = async (e) => {
        e.preventDefault();
        const title = box.querySelector("#sugTitle").value.trim();
        const category = box.querySelector("#sugCat").value;
        const description = desc.value.trim();
        if (title.length < 3 || description.length < 5) return toast("Preencha um título e uma descrição válidos.");
        const btn = box.querySelector("#sugSubmit");
        btn.disabled = true;
        try {
          await cloud.addSuggestion({ title, category, description });
          box.querySelector("#sugTitle").value = "";
          desc.value = "";
          ch.textContent = "0 / 1000";
          toast("Sugestão enviada! Obrigado por contribuir.");
          await loadList();
        } catch (err) {
          toast("Não foi possível enviar a sugestão. Tente novamente.");
        } finally {
          btn.disabled = false;
        }
      };
    }

    function renderListArea() {
      const box = node.querySelector("#sugListArea");
      if (!cs.configured) {
        box.innerHTML = "";
        return;
      }
      if (loading) {
        box.innerHTML = `<div class="sheet empty"><p class="muted">Carregando sugestões…</p></div>`;
        return;
      }
      if (loadError) {
        box.innerHTML = `<div class="sheet empty"><p class="muted">Não foi possível carregar as sugestões agora (offline ou regras do Firestore pendentes).</p><button type="button" class="btn sm" id="sugRetry">Tentar novamente</button></div>`;
        box.querySelector("#sugRetry").onclick = loadList;
        return;
      }

      const uid = cs.user ? cs.user.uid : "";
      let list = items.slice();
      if (filterCat === "mine" && uid) list = list.filter((x) => x.authorUid === uid);
      else if (filterCat !== "all") list = list.filter((x) => x.category === filterCat);

      if (sortMode === "votes") {
        list.sort((a, b) => (b.votesCount - a.votesCount) || (b.createdAtMs - a.createdAtMs));
      } else {
        list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      }

      const filterBtns = [
        ["all", `Todas (${items.length})`],
        ...Object.entries(CATEGORIES).map(([k, v]) => [k, v]),
        ...(uid ? [["mine", "Minhas"]] : [])
      ].map(([k, l]) => `<button type="button" data-f="${k}" class="${filterCat === k ? "on" : ""}">${esc(l)}</button>`).join("");

      const cardsHTML = list.length
        ? list.map((s) => {
            const voted = uid && s.voterUids.includes(uid);
            const st = STATUS[s.status] || STATUS.nova;
            const dateTxt = s.createdAtMs ? new Date(s.createdAtMs).toLocaleDateString("pt-BR") : "agora";
            const own = uid && s.authorUid === uid;
            return `<article class="sheet sug-card" data-id="${esc(s.id)}">
              <button type="button" class="vote-btn ${voted ? "voted" : ""}" data-vote="${esc(s.id)}" aria-pressed="${voted}" title="${voted ? "Remover voto" : "Votar nesta sugestão"}">
                ${icon("up")}
                <span>${s.votesCount}</span>
              </button>
              <div class="sug-body">
                <div class="row" style="gap:6px;margin-bottom:4px">
                  <span class="pill">${esc(CATEGORIES[s.category] || "Outro")}</span>
                  <span class="pill ${st.cls}">${esc(st.label)}</span>
                </div>
                <h3>${esc(s.title)}</h3>
                <p class="sug-desc">${esc(s.description)}</p>
                <div class="sug-meta">
                  <span>por <b>${esc(s.authorName)}</b> · ${esc(dateTxt)}</span>
                  ${own ? `<button type="button" class="btn sm ghost" data-sdel="${esc(s.id)}">Excluir</button>` : ""}
                </div>
              </div>
            </article>`;
          }).join("")
        : `<div class="sheet empty">${icon("bulb")}<p>Nenhuma sugestão nesta categoria ainda. Seja o primeiro a enviar!</p></div>`;

      box.innerHTML = `
        <div class="row" style="margin-bottom:8px">
          <h2 style="margin:0">Ideias da comunidade</h2>
          <span class="spacer"></span>
          <div class="seg" role="radiogroup" aria-label="Ordenar sugestões">
            <label><input type="radio" name="ssort" value="votes" ${sortMode === "votes" ? "checked" : ""}>Mais votadas</label>
            <label><input type="radio" name="ssort" value="recent" ${sortMode === "recent" ? "checked" : ""}>Mais recentes</label>
          </div>
        </div>
        <div class="filters">${filterBtns}</div>
        <div class="grid" style="gap:10px">${cardsHTML}</div>
      `;

      box.querySelectorAll(".filters button").forEach((b) => b.onclick = () => {
        filterCat = b.dataset.f;
        renderListArea();
      });
      box.querySelectorAll("input[name=ssort]").forEach((i) => i.onchange = () => {
        sortMode = i.value;
        renderListArea();
      });
      box.querySelectorAll("[data-vote]").forEach((b) => b.onclick = async () => {
        if (!cs.user) return cloud.signInGoogle();
        const id = b.dataset.vote;
        const item = items.find((x) => x.id === id);
        if (!item) return;
        const wasVoted = item.voterUids.includes(uid);
        // atualização otimista
        if (wasVoted) {
          item.voterUids = item.voterUids.filter((u) => u !== uid);
          item.votesCount = Math.max(0, item.votesCount - 1);
        } else {
          item.voterUids = [...item.voterUids, uid];
          item.votesCount++;
        }
        renderListArea();
        try {
          await cloud.toggleVote(id, wasVoted);
        } catch (err) {
          // rollback em caso de erro
          if (wasVoted) {
            item.voterUids = [...item.voterUids, uid];
            item.votesCount++;
          } else {
            item.voterUids = item.voterUids.filter((u) => u !== uid);
            item.votesCount = Math.max(0, item.votesCount - 1);
          }
          renderListArea();
          toast("Não foi possível registrar seu voto.");
        }
      });
      box.querySelectorAll("[data-sdel]").forEach((b) => b.onclick = async () => {
        if (!confirm("Excluir esta sugestão?")) return;
        const id = b.dataset.sdel;
        try {
          await cloud.deleteSuggestion(id);
          items = items.filter((x) => x.id !== id);
          toast("Sugestão excluída.");
          renderListArea();
        } catch (err) {
          toast("Não foi possível excluir a sugestão.");
        }
      });
    }

    async function loadList() {
      if (!cs.configured) return;
      loading = true;
      loadError = false;
      renderListArea();
      try {
        items = await cloud.listSuggestions();
      } catch (err) {
        loadError = true;
      } finally {
        loading = false;
        renderListArea();
      }
    }

    renderAuthArea();
    renderListArea();
    mount(node);
    if (cs.configured) loadList();
  };
})();
