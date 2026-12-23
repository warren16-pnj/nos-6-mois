(() => {
  "use strict";

  const CLE = "album6mois-v2";
  const app = document.getElementById("app");
  const { subtle } = crypto;

  // Pour toi (Warren) : ajoute ?reset à la fin de l'adresse pour tout reverrouiller.
  if (location.search.includes("reset")) {
    localStorage.removeItem(CLE);
    location.replace(location.pathname);
    return;
  }

  // Progression sauvegardée sur le téléphone :
  // cles[i] = clé du niveau i débloqué (niveau nbMois = message final)
  // code / reponses = pour tout redébloquer si l'album a été rechiffré depuis.
  const etat = Object.assign({ cles: [], code: "", reponses: [], masque: false }, lire());
  function lire() { try { return JSON.parse(localStorage.getItem(CLE)) || {}; } catch { return {}; } }
  function sauver() { try { localStorage.setItem(CLE, JSON.stringify(etat)); } catch { /* aperçu sans stockage */ } }

  let INDEX = null;
  let GENERAL = { titre: "", sousTitre: "" };
  const moisCache = [];
  const photoCache = new Map();
  let dejaRejoue = false;
  let allerADevinette = false;

  // ---------- Crypto ----------
  const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const enB64 = (u8) => btoa(String.fromCharCode(...u8));
  const normaliser = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, ""); // seuls les lettres et les chiffres comptent

  async function cleDepuisTexte(texte, selB64) {
    const base = await subtle.importKey("raw", new TextEncoder().encode(normaliser(texte)), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey({ name: "PBKDF2", salt: deB64(selB64), iterations: INDEX.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  }
  const importer = (b64) => subtle.importKey("raw", deB64(b64), "AES-GCM", false, ["decrypt"]);
  async function dechiffrer(cle, octets) {
    return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: octets.slice(0, 12) }, cle, octets.slice(12)));
  }
  async function telecharger(id) {
    const r = await fetch("data/" + id + ".txt");
    if (!r.ok) throw new Error("fichier manquant");
    return deB64((await r.text()).trim());
  }
  async function lireJson(id, niveau) {
    const octets = await dechiffrer(await importer(etat.cles[niveau]), await telecharger(id));
    return JSON.parse(new TextDecoder().decode(octets));
  }
  // Essaie un texte (code ou réponse) contre des clés emballées ; renvoie la clé trouvée ou null.
  async function essayer(texte, selB64, emballages) {
    const cle = await cleDepuisTexte(texte, selB64);
    for (const e of emballages) {
      try { return enB64(await dechiffrer(cle, deB64(e))); } catch { /* pas celle-là */ }
    }
    return null;
  }

  // ---------- Chargement ----------
  async function chargerMois(i) {
    if (moisCache[i]) return moisCache[i];
    const m = await lireJson(INDEX.mois[i], i);
    moisCache[i] = m;
    // Mois sans devinette : le suivant s'ouvre tout seul (même clé).
    if (!m.devinette && etat.cles.length === i + 1) { etat.cles.push(etat.cles[i]); sauver(); }
    return m;
  }
  async function urlPhoto(p, niveau) {
    if (!photoCache.has(p.id)) {
      photoCache.set(p.id, (async () => {
        const octets = await dechiffrer(await importer(etat.cles[niveau]), await telecharger(p.id));
        return URL.createObjectURL(new Blob([octets], { type: p.type }));
      })());
    }
    return photoCache.get(p.id);
  }

  // Si l'album a été rechiffré (nouvelles clés), on rejoue le code et les réponses.
  async function rejouer() {
    const c = etat.code && await essayer(etat.code, INDEX.sel, [INDEX.porte]);
    if (!c) return false;
    etat.cles = [c]; moisCache.length = 0; photoCache.clear();
    for (let i = 0; i < INDEX.nbMois && etat.cles.length === i + 1; i++) {
      const m = await chargerMois(i);
      if (m.devinette) {
        let k = null;
        for (const r of etat.reponses) if (!k) k = await essayer(r, m.devinette.sel, m.devinette.cles);
        if (k) etat.cles.push(k);
      }
    }
    sauver();
    return true;
  }

  // ---------- DOM ----------
  function el(tag, attrs = {}, ...enfants) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "style") n.style.cssText = v;
      else n.setAttribute(k, v);
    }
    for (const e of enfants.flat()) if (e != null && e !== false) n.append(e);
    return n;
  }
  const rendre = (...items) => app.replaceChildren(...items.flat().filter((x) => x != null && x !== false));
  function secouer(n) { n.classList.remove("erreur"); void n.offsetWidth; n.classList.add("erreur"); }

  function img(p, niveau, attrs = {}) {
    if (p.type && p.type.startsWith("video/")) {
      const v = el("video", { controls: "", playsinline: "", preload: "metadata", loop: "" });
      v.addEventListener("loadedmetadata", () => { if (v.currentTime === 0) v.currentTime = 0.05; }, { once: true }); // affiche la 1re image
      urlPhoto(p, niveau).then((u) => (v.src = u)).catch(() => {});
      return v;
    }
    const i = el("img", { alt: "", ...attrs });
    urlPhoto(p, niveau).then((u) => (i.src = u)).catch(() => {});
    return i;
  }
  function polaroid(p, niveau, k) {
    const video = p.type && p.type.startsWith("video/");
    return el("figure", { class: "photo" + (p.pudique ? " pudique" : ""), style: `--r:${k % 2 ? 1.2 : -1.2}deg` },
      img(p, niveau, video ? {} : { loading: "lazy", onclick: () => ouvrir(p, niveau) }),
      p.legende ? el("figcaption", {}, p.legende) : null,
    );
  }

  function pluieDeCoeurs() {
    const emojis = ["❤️", "💖", "💕", "✨", "🥰"];
    for (let i = 0; i < 24; i++) {
      const c = el("div", {
        class: "coeur-vole",
        style: `left:${Math.random() * 100}vw;animation-delay:${Math.random() * .8}s;font-size:${1.2 + Math.random() * 1.6}rem`,
      }, emojis[i % emojis.length]);
      document.body.append(c);
      setTimeout(() => c.remove(), 3600);
    }
  }

  function chargement(txt = "…") { rendre(el("div", { class: "porte" }, el("div", { class: "coeur" }, "❤️"), el("p", {}, txt))); }

  // ---------- Écran 1 : le code d'entrée ----------
  function ecranCode() {
    const champ = el("input", { type: "password", placeholder: "Code secret", autocomplete: "off" });
    const bouton = el("button", {}, "Entrer");
    const indice = el("p", { class: "indice", hidden: "" }, INDEX.indiceCode || "");
    const valider = async () => {
      if (!champ.value.trim()) return;
      bouton.disabled = true; bouton.textContent = "…";
      const cle = await essayer(champ.value, INDEX.sel, [INDEX.porte]);
      bouton.disabled = false; bouton.textContent = "Entrer";
      if (cle) {
        etat.cles = [cle]; etat.code = champ.value; etat.reponses = []; sauver();
        pluieDeCoeurs(); afficher();
      } else { secouer(champ); champ.value = ""; if (INDEX.indiceCode) indice.hidden = false; }
    };
    bouton.addEventListener("click", valider);
    champ.addEventListener("keydown", (e) => e.key === "Enter" && valider());
    rendre(el("div", { class: "porte" },
      el("div", { class: "coeur" }, "❤️"),
      el("p", { class: "sous-titre" }, "Entre le code secret"),
      champ, bouton, indice,
    ));
    champ.focus();
  }

  // ---------- Écran 2 : la liste des mois ----------
  async function ecranAccueil() {
    const n = INDEX.nbMois;
    for (let i = 0; i < n && i < etat.cles.length; i++) await chargerMois(i);

    const tuiles = [];
    for (let i = 0; i < n; i++) {
      if (i >= etat.cles.length) {
        tuiles.push(el("div", { class: "mois-tuile verrou" }, el("span", {}, "🔒"), el("b", {}, (INDEX.titres && INDEX.titres[i]) || "Mois " + (i + 1))));
        continue;
      }
      const m = moisCache[i];
      tuiles.push(el("button", { class: "mois-tuile", onclick: () => (location.hash = "mois-" + (i + 1)) },
        m.photos[0] ? img(m.photos[0], i) : null,
        el("div", { class: "bandeau" }, el("b", {}, m.titre), el("small", {}, m.date)),
      ));
    }

    let bas;
    if (etat.cles.length > n) {
      const f = await lireJson(INDEX.final, n);
      bas = el("div", { class: "final" }, "💌", el("br"), f.message);
    } else {
      bas = el("p", { class: "progression" }, `${etat.cles.length} / ${n} mois débloqués — résous la devinette pour ouvrir le suivant`);
    }
    rendre(
      el("h1", {}, coeurSecret(), el("span", {}, GENERAL.titre), coeurSecret()),
      el("p", { class: "sous-titre" }, GENERAL.sousTitre),
      el("div", { class: "mois-liste" }, tuiles),
      bas,
    );
  }

  // Petits cœurs autour du titre : une fois tout débloqué, ils masquent / réaffichent les textes.
  function coeurSecret() {
    return el("button", { class: "coeur-secret", "aria-label": "", onclick: () => {
      if (etat.cles.length <= INDEX.nbMois) return; // pas encore tout débloqué : rien ne se passe
      etat.masque = !etat.masque; sauver(); appliquerMasque();
      bulle(etat.masque ? "Commentaires et photos cachés 🙈" : "Commentaires et photos affichés ❤️");
    } }, "♥");
  }
  function bulle(texte) {
    document.querySelectorAll(".bulle").forEach((b) => b.remove());
    const b = el("div", { class: "bulle", role: "status" }, texte);
    document.body.append(b);
    setTimeout(() => b.remove(), 2200);
  }
  function appliquerMasque() {
    document.body.classList.toggle("sans-textes", !!etat.masque && etat.cles.length > (INDEX ? INDEX.nbMois : 1e9));
  }

  // ---------- Écran 3 : un mois ----------
  async function ecranMois(i) {
    const m = await chargerMois(i);
    const photos = m.photos.map((p, k) => polaroid(p, i, k));
    rendre(
      el("button", { class: "retour", onclick: () => (location.hash = "") }, "← Tous les mois"),
      el("div", { class: "entete-mois" }, el("h2", {}, m.titre), m.date ? el("p", {}, m.date) : null),
      m.message ? el("p", { class: "message" }, m.message) : null,
      el("div", { class: "galerie" }, photos),
      m.devinette ? blocDevinette(m, i) : null,
    );
    const d = allerADevinette && app.querySelector(".devinette");
    allerADevinette = false;
    if (d) d.scrollIntoView({ block: "start" }); else window.scrollTo(0, 0);
  }

  function blocDevinette(m, i, celebrer = false) {
    const d = m.devinette;
    const dernier = i === INDEX.nbMois - 1;
    const recompense = dernier ? "le message final 💌" : (INDEX.titres && INDEX.titres[i + 1]) || `le mois ${i + 2}`;

    if (i + 1 < etat.cles.length) {
      const bloc = el("div", { class: "devinette resolue" },
        el("h3", {}, "Devinette résolue ✓"),
        el("p", { class: "question" }, d.question),
      );
      const suite = dernier
        ? el("button", { onclick: () => (location.hash = "") }, "Lire le message final 💌")
        : el("button", { onclick: () => (location.hash = "mois-" + (i + 2)) }, `Ouvrir ${recompense} →`);
      const apres = d.apres ? lireJson(d.apres, i + 1).catch(() => null) : Promise.resolve(null);
      apres.then((a) => {
        const devoile = (n) => { if (celebrer && n) n.classList.add("devoile"); return n; };
        if (d.photo) {
          const f = polaroid({ ...d.photo, legende: (a && a.legendePhoto) || "" }, i, 0);
          devoile(f.querySelector("figcaption"));
          bloc.append(f);
        }
        if (a && a.photo) bloc.append(devoile(el("p", { class: "revele" }, "📸 Photo débloquée")), devoile(polaroid({ ...a.photo, legende: a.legende }, i + 1, 1)));
        bloc.append(devoile(suite));
        if (celebrer) requestAnimationFrame(() => {
          const cible = bloc.querySelector(".photo.devoile") || bloc.querySelector(".photo") || bloc;
          const viser = () => cible.scrollIntoView({ behavior: "smooth", block: "center" });
          viser();
          const im = cible.querySelector("img");
          if (im && !(im.complete && im.naturalHeight)) im.addEventListener("load", viser, { once: true }); // recentre quand la photo a sa taille
          celebration(i);
        });
      });
      return bloc;
    }

    const champ = el("input", { type: "text", placeholder: "Ta réponse…", autocomplete: "off", autocapitalize: "off" });
    const bouton = el("button", {}, "Valider");
    const indice = el("p", { class: "indice", hidden: "" }, "Indice : " + d.indice);
    let essais = 0;
    const valider = async () => {
      if (!normaliser(champ.value)) return;
      bouton.disabled = true; bouton.textContent = "…";
      const cle = await essayer(champ.value, d.sel, d.cles);
      bouton.disabled = false; bouton.textContent = "Valider";
      if (cle) {
        etat.cles[i + 1] = cle; etat.reponses.push(champ.value); sauver();
        // On reste sur l'énigme : seul ce bloc est remplacé, avec son animation.
        const nouveau = blocDevinette(m, i, true);
        blocQuestion.replaceWith(nouveau);
      } else {
        essais++; secouer(champ); champ.value = "";
        if (d.indice && essais >= 2) indice.hidden = false;
      }
    };
    bouton.addEventListener("click", valider);
    champ.addEventListener("keydown", (e) => e.key === "Enter" && valider());

    const blocQuestion = el("div", { class: "devinette" },
      el("h3", {}, "🔐 Devinette"),
      el("p", { class: "question" }, d.question),
      d.photo ? polaroid({ ...d.photo, legende: "" }, i, 0) : null,
      champ, bouton, indice,
      el("small", { class: "indice" }, "Bonne réponse = " + recompense),
    );
    return blocQuestion;
  }

  // ---------- Animations de bonne réponse : une différente par mois ----------
  function particule(txt, x, y, images, opts) {
    const n = el("div", { class: "particule", style: `left:${x}px;top:${y}px;font-size:${opts.taille || 1.6}rem` }, txt);
    document.body.append(n);
    const a = n.animate(images, { duration: opts.duree || 1400, delay: opts.delai || 0, easing: opts.easing || "cubic-bezier(.2,.7,.3,1)", fill: "both" });
    a.onfinish = () => n.remove();
    setTimeout(() => n.remove(), (opts.duree || 1400) + (opts.delai || 0) + 300);
  }
  const hasard = (a, b) => a + Math.random() * (b - a);
  const COEURS = ["❤️", "💖", "💕", "💗", "💘"];
  function celebration(i) {
    const W = innerWidth, H = innerHeight;
    const cx = W / 2, cy = H * .45;
    const T = (x, y, s = 1, rot = 0) => `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(${s}) rotate(${rot}deg)`;
    const animations = [
      () => { // Juin : un gros cœur qui gonfle puis explose
        particule("❤️", cx, cy, [{ transform: T(0, 0, .2), opacity: 0 }, { transform: T(0, 0, 3.2), opacity: 1, offset: .55 }, { transform: T(0, 0, 4), opacity: 0 }], { duree: 900, taille: 2.4, easing: "ease-in" });
        for (let k = 0; k < 28; k++) {
          const ang = (k / 28) * Math.PI * 2, d = hasard(110, 200);
          particule(COEURS[k % 5], cx, cy, [{ transform: T(0, 0, .3), opacity: 1 }, { transform: T(Math.cos(ang) * d, Math.sin(ang) * d, 1, hasard(-90, 90)), opacity: 0 }], { duree: 1100, delai: 520, taille: hasard(1, 1.8) });
        }
      },
      () => { // Juillet : plein de cœurs qui s'envolent depuis le bas
        for (let k = 0; k < 26; k++) {
          const x = hasard(20, W - 20);
          particule(COEURS[k % 5], x, H + 30, [{ transform: T(0, 0), opacity: 0 }, { opacity: 1, offset: .15 }, { transform: T(hasard(-60, 60), -H - 80, hasard(.8, 1.4), hasard(-30, 30)), opacity: 0 }], { duree: hasard(1800, 2600), delai: hasard(0, 700), taille: hasard(1.2, 2.2), easing: "ease-out" });
        }
      },
      () => { // Août : une pluie de cœurs qui tombent
        for (let k = 0; k < 30; k++) {
          const x = hasard(10, W - 10);
          particule(["💋", "❤️", "🔥", "💦", "💕"][k % 5], x, -40, [{ transform: T(0, 0, 1, 0), opacity: 1 }, { transform: T(hasard(-40, 40), H + 80, 1, hasard(-180, 180)), opacity: .9 }], { duree: hasard(1500, 2300), delai: hasard(0, 800), taille: hasard(1.1, 2), easing: "ease-in" });
        }
      },
      () => { // Septembre : un anneau de cœurs qui tourne et s'agrandit
        for (let k = 0; k < 18; k++) {
          const a0 = (k / 18) * Math.PI * 2;
          const images = [];
          for (let t = 0; t <= 1.0001; t += .125) {
            const a = a0 + t * Math.PI * 2, d = 20 + t * 170;
            images.push({ transform: T(Math.cos(a) * d, Math.sin(a) * d, .6 + t * .8), opacity: t > .8 ? (1 - t) * 5 : 1 });
          }
          particule(k % 3 ? "💗" : "🚆", cx, cy, images, { duree: 1700, easing: "linear", taille: 1.4 });
        }
      },
      () => { // Octobre : un cœur qui bat trois fois puis s'envole
        particule("💓", cx, cy, [
          { transform: T(0, 0, .5), opacity: 0 }, { transform: T(0, 0, 2.6), opacity: 1, offset: .12 }, { transform: T(0, 0, 2), offset: .22 },
          { transform: T(0, 0, 3), offset: .34 }, { transform: T(0, 0, 2), offset: .46 }, { transform: T(0, 0, 3.4), offset: .6 },
          { transform: T(0, 0, 2.4), offset: .72 }, { transform: T(0, -H * .6, 1.2), opacity: 0 }], { duree: 2000, easing: "ease-in-out", taille: 2.2 });
        for (let k = 0; k < 12; k++) particule("⛸️", hasard(20, W - 20), hasard(H * .2, H * .8), [{ transform: T(-60, 0, .4), opacity: 0 }, { opacity: 1, offset: .3 }, { transform: T(60, -20, 1), opacity: 0 }], { duree: 1200, delai: 1100 + k * 60, taille: 1.2 });
      },
      () => { // Novembre : un feu d'artifice de cœurs
        for (let b = 0; b < 4; b++) {
          const bx = hasard(W * .2, W * .8), by = hasard(H * .2, H * .55);
          for (let k = 0; k < 14; k++) {
            const ang = (k / 14) * Math.PI * 2, d = hasard(60, 110);
            particule(["✨", "💖", "⭐", "💕"][k % 4], bx, by, [{ transform: T(0, 0, .2), opacity: 1 }, { transform: T(Math.cos(ang) * d, Math.sin(ang) * d + 40, 1), opacity: 0 }], { duree: 1200, delai: b * 380, taille: hasard(.9, 1.5), easing: "cubic-bezier(.1,.8,.4,1)" });
          }
        }
      },
      () => { // Décembre : une neige de cœurs et de flocons pour Noël
        for (let k = 0; k < 40; k++) {
          const x = hasard(0, W), dx = hasard(-50, 50);
          particule(["❄️", "❤️", "🎄", "✨", "🎁"][k % 5], x, -30, [
            { transform: T(0, 0, 1), opacity: 0 }, { opacity: 1, offset: .1 },
            { transform: T(dx, H * .5, 1, 90), offset: .5 }, { transform: T(-dx, H + 60, 1, 180), opacity: .8 }],
            { duree: hasard(2600, 3600), delai: hasard(0, 1400), taille: hasard(1, 1.9), easing: "linear" });
        }
      },
    ];
    (animations[i] || animations[0])();
  }

  // ---------- Visionneuse plein écran ----------
  const vis = document.getElementById("visionneuse");
  function ouvrir(p, niveau) {
    urlPhoto(p, niveau).then((u) => (vis.querySelector("img").src = u));
    vis.querySelector(".legende").textContent = p.legende || "";
    vis.hidden = false;
  }
  vis.addEventListener("click", () => (vis.hidden = true));

  // ---------- Navigation ----------
  async function afficher() {
    try {
      if (!etat.cles.length) return ecranCode();
      if (!GENERAL.titre) GENERAL = await lireJson(INDEX.general, 0);
      document.title = GENERAL.titre;
      appliquerMasque();
      const m = /^#mois-(\d+)$/.exec(location.hash);
      const i = m ? Number(m[1]) - 1 : -1;
      if (i >= 0 && i < INDEX.nbMois && i < etat.cles.length) await ecranMois(i);
      else await ecranAccueil();
    } catch (e) {
      // Clés plus valables (album mis à jour) : on rejoue une fois, sinon retour au code.
      console.warn(e);
      GENERAL = { titre: "" };
      if (!dejaRejoue) {
        dejaRejoue = true;
        chargement("Mise à jour de l'album…");
        if (await rejouer().catch(() => false)) return afficher();
      }
      etat.cles = []; sauver(); ecranCode();
    }
  }

  async function demarrer() {
    chargement();
    INDEX = await (await fetch("data/album.json", { cache: "no-cache" })).json();
    window.addEventListener("hashchange", afficher);
    afficher();
  }
  demarrer();

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
