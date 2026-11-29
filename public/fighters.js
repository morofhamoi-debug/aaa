export function createFighterManager(deps) {
  const { api, haptic, say, esc, avatar, upload, main, setNav, isAdmin, showModal, closeModal } = deps;
  let cache = [];
  let activeFighterId = null;

  function valueOf(container, key) {
    return container.querySelector('[data-field="' + key + '"]')?.value?.trim() ?? "";
  }

  function field(label, key, value, type = "text", hint = "", required = false, min = "", max = "", step = "1") {
    return '<div class="field">' +
      '<label for="fighter-' + key + '">' + esc(label) + (required ? ' <span class="required-mark">*</span>' : '') + '</label>' +
      '<input id="fighter-' + key + '" data-field="' + key + '" type="' + type + '" value="' + esc(value ?? "") + '"' +
      (required ? ' required' : '') + (min !== "" ? ' min="' + min + '"' : '') +
      (max !== "" ? ' max="' + max + '"' : '') + (type === "number" ? ' step="' + step + '" inputmode="decimal"' : '') + '>' +
      (hint ? '<small class="field-hint">' + esc(hint) + '</small>' : '') + '</div>';
  }

  function formMarkup(fields = true, fighter = null) {
    const f = fighter || {};
    return (fields ? '<div class="field photo-field"><label>Фотография бойца</label><div class="photo-upload">' +
      '<div class="photo-preview" id="fighterPhotoPreview">' + (f.photo_url ? '<img src="' + esc(f.photo_url) + '" alt="Фото бойца">' : '<span>PHOTO</span>') + '</div>' +
      '<div class="photo-upload-copy"><strong>Загрузить фотографию</strong><small>PNG, WebP или JPEG · до 10 МБ</small>' +
      '<input class="fighter-photo" type="file" accept="image/png,image/webp,image/jpeg" aria-label="Выбрать фотографию"></div></div>' +
      '<input type="hidden" data-field="photo_url" value="' + esc(f.photo_url || "") + '">' +
      '<input type="hidden" data-field="photo_path" value="' + esc(f.photo_path || "") + '"></div>' : '') +
      '<section class="form-section"><header><span>01</span><div><h4>Личные данные</h4><p>Имя и основная информация</p></div></header>' +
      '<div class="field-grid">' +
      field("Имя и фамилия", "full_name", f.full_name, "text", "Например: Ислам Махачев", true) +
      field("Прозвище", "nickname", f.nickname) +
      field("Страна", "nationality", f.nationality, "text", "Гражданство или страна представления") +
      field("Город", "city", f.city) +
      '</div></section>' +
      '<section class="form-section"><header><span>02</span><div><h4>Физические данные</h4><p>Антропометрия и дивизион</p></div></header>' +
      '<div class="field-grid">' +
      field("Возраст, лет", "age_years", f.age_years, "number", "", false, "18", "60") +
      field("Рост, см", "height_cm", f.height_cm, "number", "", false, "120", "230") +
      field("Вес, кг", "weight_kg", f.weight_kg, "number", "", false, "30", "200", "0.1") +
      field("Размах рук, см", "reach_cm", f.reach_cm, "number", "Необязательно", false, "120", "250") +
      field("Весовая категория", "weight_class", f.weight_class) +
      field("Стойка", "stance", f.stance, "text", "Правша / левша / switch") +
      '</div></section>' +
      '<section class="form-section"><header><span>03</span><div><h4>Спортивная статистика</h4><p>Рекорд и способы завершения</p></div></header>' +
      '<div class="field-grid">' +
      field("Победы", "wins", f.wins ?? 0, "number", "", false, "0", "1000") +
      field("Поражения", "losses", f.losses ?? 0, "number", "", false, "0", "1000") +
      field("Ничьи", "draws", f.draws ?? 0, "number", "", false, "0", "1000") +
      field("Победы KO / TKO", "ko_wins", f.ko_wins ?? 0, "number", "", false, "0", "1000") +
      field("Победы сабмишеном", "submission_wins", f.submission_wins ?? 0, "number", "", false, "0", "1000") +
      field("Организация", "organization", f.organization, "text", "UFC, PFL, ONE Championship и т. д.") +
      '</div><small class="field-hint form-note">KO/TKO и сабмишены вместе не могут превышать общее число побед.</small></section>' +
      '<section class="form-section"><header><span>04</span><div><h4>О бойце</h4><p>Биография и дополнительные сведения</p></div></header>' +
      '<div class="field"><label for="fighter-bio">Биография</label><textarea id="fighter-bio" data-field="bio" maxlength="4000" placeholder="Краткая биография, спортивный путь и достижения...">' + esc(f.bio || "") + '</textarea></div>' +
      '<div class="field"><label for="fighter-extra">Дополнительная информация</label><textarea id="fighter-extra" data-field="extra_info" maxlength="4000" placeholder="Тренировочный зал, тренер, титулы и другие сведения...">' + esc(f.extra_info || "") + '</textarea></div>' +
      '</section>';
  }

  function collect(container) {
    const payload = {};
    container.querySelectorAll("[data-field]").forEach(el => { payload[el.dataset.field] = el.value.trim(); });
    const numeric = ["age_years", "height_cm", "weight_kg", "reach_cm", "wins", "losses", "draws", "ko_wins", "submission_wins"];
    for (const key of numeric) {
      if (payload[key] === "") payload[key] = ["wins", "losses", "draws", "ko_wins", "submission_wins"].includes(key) ? 0 : null;
      else payload[key] = Number(payload[key].replace(",", "."));
    }
    return payload;
  }

  async function save(container, fighter = null) {
    const payload = collect(container);
    if (!payload.full_name || payload.full_name.length < 2) throw new Error("Укажите имя и фамилию бойца.");
    const file = container.querySelector(".fighter-photo")?.files?.[0];
    if (file) {
      const image = await upload(file, "fighter");
      payload.photo_url = image.url;
      payload.photo_path = image.path;
    }
    const result = await api(fighter ? "/api/admin/fighters/" + fighter.id : "/api/admin/fighters", {
      method: fighter ? "PATCH" : "POST",
      body: payload
    });
    return result;
  }

  function bindPhotoPreview(root = document) {
    const input = root.querySelector(".fighter-photo");
    if (!input) return;
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;
      const preview = root.querySelector("#fighterPhotoPreview");
      if (!preview) return;
      const reader = new FileReader();
      reader.onload = () => { preview.innerHTML = '<img src="' + String(reader.result) + '" alt="Предпросмотр фотографии">'; };
      reader.readAsDataURL(file);
    });
  }

  function showEditor(fighter, onSaved) {
    const edit = Boolean(fighter);
    showModal(edit ? "Редактировать профиль" : "Новый боец",
      '<form id="fighterEditorForm" class="fighter-editor">' + formMarkup(true, fighter) +
      '<div class="form-actions"><button type="button" class="secondary-btn" id="fighterCancel">Отмена</button>' +
      '<button type="submit" class="primary-btn" id="fighterSave">' + (edit ? "Сохранить изменения" : "Сохранить бойца") + '</button></div></form>');
    const form = document.getElementById("fighterEditorForm");
    const saveButton = document.getElementById("fighterSave");
    bindPhotoPreview(form);
    document.getElementById("fighterCancel").onclick = closeModal;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      saveButton.disabled = true;
      saveButton.textContent = "Сохранение...";
      try {
        const result = await save(form, fighter);
        closeModal();
        say(edit ? "Профиль обновлён." : "Боец добавлен в базу.");
        if (typeof onSaved === "function") await onSaved(result);
        else if (edit) await openProfile(result.id);
        else await renderList();
      } catch (error) {
        say(error.message || "Не удалось сохранить профиль.");
        saveButton.disabled = false;
        saveButton.textContent = edit ? "Сохранить изменения" : "Сохранить бойца";
      }
    });
  }

  async function create(onSaved) {
    haptic();
    showEditor(null, onSaved);
  }

  async function edit(target, onSaved) {
    try {
      const fighter = typeof target === "string" ? await api("/api/fighters/" + target) : target;
      if (!fighter) throw new Error("Боец не найден.");
      haptic();
      showEditor(fighter, onSaved);
    } catch (error) {
      say(error.message || "Не удалось открыть профиль.");
    }
  }

  function metric(label, value, suffix = "") {
    return '<div class="profile-metric"><span>' + esc(label) + '</span><strong>' +
      esc(value === null || value === undefined || value === "" ? "—" : String(value) + suffix) + '</strong></div>';
  }

  function renderDetails(fighter) {
    const rows = [
      ["Страна", fighter.nationality], ["Город", fighter.city], ["Весовая категория", fighter.weight_class],
      ["Стойка", fighter.stance], ["Организация", fighter.organization], ["Размах рук", fighter.reach_cm ? fighter.reach_cm + " см" : null]
    ].filter(row => row[1]);
    return rows.map(row => '<div class="profile-detail"><span>' + esc(row[0]) + '</span><strong>' + esc(row[1]) + '</strong></div>').join("");
  }

  async function openProfile(id) {
    try {
      const fighter = await api("/api/fighters/" + id);
      activeFighterId = fighter.id;
      setNav("fighters");
      const adminActions = isAdmin() ?
        '<div class="profile-actions"><button class="secondary-btn" id="editFighterProfile">Редактировать</button><button class="danger-btn" id="deleteFighterProfile">Удалить профиль</button></div>' : "";
      main.innerHTML =
        '<section class="fighter-profile-page">' +
          '<div class="page-head"><button class="back" id="fighterBack" aria-label="Назад">←</button><div><p class="eyebrow">FIGHTER PROFILE</p><h2>Профиль бойца</h2></div></div>' +
          '<div class="fighter-profile-hero">' +
            '<div class="fighter-profile-portrait">' + avatar(fighter.photo_url, fighter.full_name) + '</div>' +
            '<div class="fighter-profile-intro"><span class="profile-kicker">' + esc(fighter.organization || "FIGHTER DATABASE") + '</span>' +
              '<h1>' + esc(fighter.full_name) + '</h1><p>' + (fighter.nickname ? '“' + esc(fighter.nickname) + '”' : esc([fighter.nationality, fighter.city].filter(Boolean).join(" · ") || "Профиль бойца")) + '</p>' +
              '<div class="profile-tags">' + (fighter.weight_class ? '<span>' + esc(fighter.weight_class) + '</span>' : '') +
                (fighter.stance ? '<span>' + esc(fighter.stance) + '</span>' : '') + '</div>' +
            '</div>' +
          '</div>' +
          '<section class="profile-section"><div class="profile-section-heading"><div><p class="eyebrow">PRO RECORD</p><h2>Рекорд</h2></div><strong class="record-total">' + [fighter.wins || 0, fighter.losses || 0, fighter.draws || 0].join("–") + '</strong></div>' +
            '<div class="record-grid"><div class="record-cell"><strong>' + (fighter.wins || 0) + '</strong><span>Победы</span></div><div class="record-cell"><strong>' + (fighter.losses || 0) + '</strong><span>Поражения</span></div><div class="record-cell"><strong>' + (fighter.draws || 0) + '</strong><span>Ничьи</span></div></div>' +
            '<div class="finish-grid"><div class="finish-cell"><span>KO / TKO</span><strong>' + (fighter.ko_wins || 0) + '</strong></div><div class="finish-cell"><span>Сабмишены</span><strong>' + (fighter.submission_wins || 0) + '</strong></div></div>' +
          '</section>' +
          '<section class="profile-section"><div class="profile-section-heading"><div><p class="eyebrow">PHYSICAL DATA</p><h2>Характеристики</h2></div></div>' +
            '<div class="profile-metrics">' + metric("Возраст", fighter.age_years, " лет") + metric("Рост", fighter.height_cm, " см") + metric("Вес", fighter.weight_kg, " кг") + metric("Размах рук", fighter.reach_cm, " см") + '</div>' +
          '</section>' +
          '<section class="profile-section"><div class="profile-section-heading"><div><p class="eyebrow">FIGHTER DETAILS</p><h2>Информация</h2></div></div>' +
            '<div class="profile-details">' + (renderDetails(fighter) || '<p class="muted-copy">Дополнительные характеристики пока не заполнены.</p>') + '</div>' +
          '</section>' +
          (fighter.bio ? '<section class="profile-section"><div class="profile-section-heading"><div><p class="eyebrow">BIOGRAPHY</p><h2>Биография</h2></div></div><p class="profile-copy">' + esc(fighter.bio) + '</p></section>' : '') +
          (fighter.extra_info ? '<section class="profile-section"><div class="profile-section-heading"><div><p class="eyebrow">ADDITIONAL</p><h2>Дополнительно</h2></div></div><p class="profile-copy">' + esc(fighter.extra_info) + '</p></section>' : '') +
          adminActions +
        '</section>';
      document.getElementById("fighterBack").onclick = () => { haptic(); renderList(); };
      document.getElementById("editFighterProfile")?.addEventListener("click", () => edit(fighter, async updated => openProfile(updated.id)));
      document.getElementById("deleteFighterProfile")?.addEventListener("click", () => remove(fighter));
    } catch (error) {
      say(error.message || "Не удалось загрузить профиль.");
      await renderList();
    }
  }

  async function remove(fighter) {
    if (!isAdmin()) return;
    if (!window.confirm("Удалить профиль «" + fighter.full_name + "»? Это действие нельзя отменить.")) return;
    try {
      await api("/api/admin/fighters/" + fighter.id, { method: "DELETE" });
      say("Профиль удалён.");
      activeFighterId = null;
      await renderList();
    } catch (error) {
      say(error.message || "Не удалось удалить профиль.");
    }
  }

  function paintList(root, search = "") {
    const term = search.trim().toLocaleLowerCase("ru");
    const items = cache.filter(f => [f.full_name, f.nickname, f.nationality, f.city, f.organization, f.weight_class]
      .some(x => String(x || "").toLocaleLowerCase("ru").includes(term)));
    const names = items.map(f => '<button class="fighter-name-pill" data-open-fighter="' + esc(f.id) + '">' + esc(f.full_name) + '</button>').join("");
    const cards = items.map(f => '<button class="fighter-card" data-open-fighter="' + esc(f.id) + '">' +
      '<span class="fighter-card-photo">' + avatar(f.photo_url, f.full_name) + '<span class="fighter-card-open">↗</span></span>' +
      '<span class="fighter-card-copy"><span class="fighter-card-kicker">' + esc(f.organization || "FIGHTER PROFILE") + '</span>' +
      '<strong>' + esc(f.full_name) + '</strong><span class="fighter-card-nickname">' + esc(f.nickname ? "“" + f.nickname + "”" : [f.nationality, f.city].filter(Boolean).join(" · ") || "Карточка бойца") + '</span>' +
      '<span class="fighter-card-meta">' + esc(f.weight_class || "Категория не указана") + '<span>' + [f.wins || 0, f.losses || 0, f.draws || 0].join("–") + '</span></span></span></button>').join("");
    root.querySelector("#fighterNameStrip").innerHTML = names || '<span class="muted-copy">Совпадений нет</span>';
    root.querySelector("#fighterCards").innerHTML = cards || '<div class="empty"><div class="empty-icon">+</div><h3>' + (term ? "Ничего не найдено" : "Пока нет бойцов") + '</h3><p>' + (term ? "Измени поисковый запрос." : (isAdmin() ? "Добавь первого бойца, чтобы создать базу профилей." : "Профили появятся здесь после добавления владельцем платформы.")) + '</p></div>';
    root.querySelector("#fighterCount").textContent = items.length + (items.length === 1 ? " ПРОФИЛЬ" : " ПРОФИЛЕЙ");
    root.querySelectorAll("[data-open-fighter]").forEach(button => button.addEventListener("click", () => { haptic(); openProfile(button.dataset.openFighter); }));
  }

  async function renderList() {
    setNav("fighters");
    main.innerHTML = '<section class="section"><div class="section-title"><div><p class="eyebrow">FIGHTER DATABASE</p><h2>Бойцы</h2></div><span>ЗАГРУЗКА</span></div><div class="skeleton"></div></section>';
    try {
      cache = [];
      let offset = 0;
      const pageSize = 250;
      let page;
      do {
        page = await api("/api/fighters?limit=" + pageSize + "&offset=" + offset);
        if (!Array.isArray(page)) throw new Error("Сервер вернул некорректный список бойцов.");
        cache.push(...page);
        offset += page.length;
      } while (page.length === pageSize);
      main.innerHTML =
        '<section class="fighter-library">' +
          '<div class="fighter-library-heading"><div><p class="eyebrow">ROUND · ROSTER MANAGEMENT</p><h1>База <em>бойцов.</em></h1><p>Профили, статистика и спортивные характеристики в одном месте.</p></div>' +
          (isAdmin() ? '<button class="primary-btn" id="addFighter">+ Добавить бойца</button>' : '') +
          '</div>' +
          '<div class="fighter-toolbar"><label class="fighter-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg><input id="fighterSearch" type="search" placeholder="Поиск по имени, стране, организации..." autocomplete="off"></label><span id="fighterCount"></span></div>' +
          '<div class="fighter-strip-heading"><span>БЫСТРЫЙ ДОСТУП</span><span>ВЫБЕРИ ПРОФИЛЬ</span></div>' +
          '<div class="fighter-name-strip" id="fighterNameStrip"></div>' +
          '<div class="fighter-grid" id="fighterCards"></div>' +
        '</section>';
      const root = main.querySelector(".fighter-library");
      paintList(root);
      root.querySelector("#fighterSearch").addEventListener("input", event => paintList(root, event.target.value));
      root.querySelector("#addFighter")?.addEventListener("click", () => create(() => renderList()));
    } catch (error) {
      main.innerHTML = '<div class="empty"><div class="empty-icon">!</div><h3>Не удалось загрузить базу</h3><p>' + esc(error.message || "Проверь подключение к серверу.") + '</p><button class="secondary-btn" id="retryFighters">Повторить</button></div>';
      main.querySelector("#retryFighters")?.addEventListener("click", renderList);
    }
  }

  return { renderList, openProfile, create, edit, remove, formMarkup, save };
}