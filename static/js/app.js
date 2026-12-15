(() => {
  const state = {
    view: "landing", // 'landing' | 'student' | 'teacher'
    settings: {
      currency_name: "코인",
      class_title: "6학년 우리반 경제교실",
      role_daily_reward: 10,
    },
    bootstrapStudents: [],
    teacherAuthenticated: false,

    // Student view state
    studentId: null,
    studentTab: "home", // 'home' | 'shop' | 'coupons' | 'history'
    studentData: null,

    // Teacher view state
    teacherTab: "students", // 'students' | 'tasks' | 'roles' | 'shop' | 'settings'
    teacherData: null,
    selectedStudentIds: new Set(),
    randomRolePreview: null,
    editingShopItem: null,
  };

  const appRoot = document.getElementById("app");
  const modalRoot = document.getElementById("modal-root");
  const toastRoot = document.getElementById("toast-root");

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function showToast(message, type = "info") {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    toastRoot.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  async function api(url, options = {}) {
    const config = {
      headers: { "Content-Type": "application/json" },
      ...options,
    };
    const res = await fetch(url, config);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || "요청 처리 중 오류가 발생했습니다.");
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function closeModal() {
    modalRoot.classList.add("hidden");
    modalRoot.innerHTML = "";
  }

  function openModal(html) {
    modalRoot.innerHTML = `<div class="modal-card">${html}</div>`;
    modalRoot.classList.remove("hidden");
    const closeBtn = modalRoot.querySelector("[data-close-modal]");
    if (closeBtn) {
      closeBtn.addEventListener("click", closeModal);
    }
  }

  modalRoot.addEventListener("click", (e) => {
    if (e.target === modalRoot) closeModal();
  });

  // ---------------------------------------------------------------------------
  // Data Loading
  // ---------------------------------------------------------------------------

  async function loadBootstrap() {
    const data = await api("/api/bootstrap");
    state.settings = data.settings;
    state.bootstrapStudents = data.students;
    state.teacherAuthenticated = data.teacher_authenticated;
    document.title = state.settings.class_title || "학급관리 웹 앱";
  }

  async function enterStudent(studentId) {
    state.studentId = Number(studentId);
    state.studentTab = "home";
    state.view = "student";
    await refreshStudentDashboard();
  }

  async function refreshStudentDashboard() {
    const data = await api(`/api/students/${state.studentId}/dashboard`);
    state.studentData = data;
    state.settings = data.settings;
    render();
  }

  async function enterTeacher() {
    if (!state.teacherAuthenticated) {
      openPinModal();
      return;
    }
    state.teacherTab = "students";
    state.view = "teacher";
    await refreshTeacherDashboard();
  }

  async function refreshTeacherDashboard() {
    try {
      const data = await api("/api/teacher/dashboard");
      state.teacherData = data;
      state.settings = data.settings;
      render();
    } catch (err) {
      if (err.status === 401) {
        state.teacherAuthenticated = false;
        state.view = "landing";
        await loadBootstrap();
        render();
        openPinModal();
        return;
      }
      showToast(err.message, "error");
    }
  }

  async function goToLanding() {
    state.view = "landing";
    state.randomRolePreview = null;
    state.editingShopItem = null;
    await loadBootstrap();
    render();
  }

  // ---------------------------------------------------------------------------
  // Modals
  // ---------------------------------------------------------------------------

  function openPinModal() {
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">👩‍🏫 교사용 화면 들어가기</h3>
        <button type="button" class="btn btn-sm btn-outline" data-close-modal>닫기</button>
      </div>
      <form id="pin-form">
        <div class="field">
          <label for="teacher-pin-input">교사 4자리 비밀번호(PIN)</label>
          <input id="teacher-pin-input" class="input" type="password" inputmode="numeric"
                 maxlength="4" placeholder="숫자 4자리 입력" autocomplete="off" required />
        </div>
        <div class="pin-hint" style="margin-top: 10px;">
          처음 사용 시 초기 PIN은 <strong>1234</strong>입니다. (교사 설정에서 변경 가능)
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" data-close-modal>취소</button>
          <button type="submit" class="btn btn-primary">들어가기</button>
        </div>
      </form>
    `);

    const input = document.getElementById("teacher-pin-input");
    input.focus();

    document.getElementById("pin-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/teacher/verify-pin", {
          method: "POST",
          body: JSON.stringify({ pin: input.value.trim() }),
        });
        state.teacherAuthenticated = true;
        closeModal();
        await enterTeacher();
      } catch (err) {
        showToast(err.message, "error");
        input.select();
      }
    });
  }

  function openCurrencyModal(studentIds, defaultMode = "give") {
    const students = state.teacherData?.students || [];
    const targetStudents = students.filter((s) => studentIds.includes(s.id));
    if (targetStudents.length === 0) {
      showToast("대상 학생을 먼저 선택해주세요.", "error");
      return;
    }

    const currency = escapeHtml(state.settings.currency_name);
    const namesLabel =
      targetStudents.length === 1
        ? `${targetStudents[0].avatar} ${targetStudents[0].name}`
        : `${targetStudents.length}명 (${targetStudents.map((s) => s.name).slice(0, 3).join(", ")}${targetStudents.length > 3 ? " 등" : ""})`;

    const presets = [
      { mode: "give", amount: 10, reason: "수업 집중 및 발표" },
      { mode: "give", amount: 20, reason: "친구 돕기·모범 행동" },
      { mode: "give", amount: 30, reason: "학급 활동 우수" },
      { mode: "deduct", amount: 10, reason: "정리정돈 미흡" },
      { mode: "deduct", amount: 20, reason: "학급 약속 위반" },
    ];

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title">💰 ${currency} 지급·차감</h3>
        <button type="button" class="btn btn-sm btn-outline" data-close-modal>닫기</button>
      </div>
      <div class="topbar-sub" style="margin-bottom: 12px;">
        대상: <strong>${escapeHtml(namesLabel)}</strong>
      </div>
      <div class="preset-row">
        ${presets
          .map(
            (p, idx) => `
          <button type="button" class="preset-chip" data-preset-idx="${idx}">
            ${p.mode === "give" ? "+" : "-"}${p.amount} ${escapeHtml(p.reason)}
          </button>
        `
          )
          .join("")}
      </div>
      <form id="currency-form" style="margin-top: 10px;">
        <div class="form-grid">
          <div class="field">
            <label for="currency-mode">구분</label>
            <select id="currency-mode" class="input">
              <option value="give" ${defaultMode === "give" ? "selected" : ""}>지급 (+${currency} & +XP)</option>
              <option value="deduct" ${defaultMode === "deduct" ? "selected" : ""}>차감 (-${currency}, XP 유지)</option>
            </select>
          </div>
          <div class="field">
            <label for="currency-amount">금액 (${currency})</label>
            <input id="currency-amount" class="input" type="number" min="1" step="1" value="10" required />
          </div>
        </div>
        <div class="field" style="margin-top: 12px;">
          <label for="currency-reason">사유</label>
          <input id="currency-reason" class="input" type="text" placeholder="예: 발표를 열심히 함" required />
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" data-close-modal>취소</button>
          <button type="submit" class="btn btn-primary">적용하기</button>
        </div>
      </form>
    `);

    modalRoot.querySelectorAll("[data-preset-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = presets[Number(btn.dataset.presetIdx)];
        document.getElementById("currency-mode").value = p.mode;
        document.getElementById("currency-amount").value = p.amount;
        document.getElementById("currency-reason").value = p.reason;
      });
    });

    document.getElementById("currency-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const mode = document.getElementById("currency-mode").value;
      const amount = Number(document.getElementById("currency-amount").value);
      const reason = document.getElementById("currency-reason").value.trim();

      try {
        await api("/api/teacher/currency", {
          method: "POST",
          body: JSON.stringify({ student_ids: studentIds, mode, amount, reason }),
        });
        closeModal();
        state.selectedStudentIds.clear();
        showToast(
          mode === "give" ? `${amount} ${state.settings.currency_name} 지급 완료!` : `${amount} ${state.settings.currency_name} 차감 완료!`,
          "success"
        );
        await refreshTeacherDashboard();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Rendering: Landing Screen
  // ---------------------------------------------------------------------------

  function renderLanding() {
    const currency = escapeHtml(state.settings.currency_name);
    const title = escapeHtml(state.settings.class_title);

    appRoot.innerHTML = `
      <div class="landing-hero">
        <h1>🏫 ${title}</h1>
        <p>우리 반 학급 화폐(${currency})를 모으고, 역할을 수행하며 함께 성장해요!</p>
      </div>

      <div class="landing-split">
        <section class="card teacher-entry-card">
          <div class="teacher-entry-icon">👩‍🏫</div>
          <div>
            <h2 class="section-title">선생님 화면</h2>
            <p class="section-desc">
              화폐 지급·차감, 오늘 할 일 승인, 1인 1역 배정, 상점 관리를 할 수 있어요.
            </p>
          </div>
          <button type="button" id="btn-enter-teacher" class="btn btn-primary">
            ${state.teacherAuthenticated ? "교사 화면 바로 들어가기" : "교사 PIN 입력 후 들어가기"}
          </button>
          <div class="pin-hint">
            초기 비밀번호(PIN): <strong>1234</strong><br />
            로그인 기능은 다음 단계에서 추가될 예정입니다.
          </div>
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🎒 학생 화면 (내 이름을 눌러 들어가세요)</h2>
              <p class="section-desc">우리 반 친구 10명의 각자 화면으로 바로 들어갑니다.</p>
            </div>
          </div>
          <div class="student-entry-grid">
            ${state.bootstrapStudents
              .map(
                (s) => `
              <button type="button" class="student-entry-card" data-enter-student="${s.id}">
                <div class="student-entry-avatar">${escapeHtml(s.avatar)}</div>
                <div class="student-entry-name">${escapeHtml(s.name)}</div>
                <div class="student-entry-meta">
                  Lv.${s.level} · ${s.balance} ${currency}
                </div>
                <div class="student-entry-meta" style="margin-top: 2px;">
                  ${escapeHtml(s.role_title || "역할 미배정")}
                </div>
              </button>
            `
              )
              .join("")}
          </div>
        </section>
      </div>
    `;

    document.getElementById("btn-enter-teacher").addEventListener("click", enterTeacher);
    appRoot.querySelectorAll("[data-enter-student]").forEach((btn) => {
      btn.addEventListener("click", () => enterStudent(btn.dataset.enterStudent));
    });
  }

  // ---------------------------------------------------------------------------
  // Rendering: Student View
  // ---------------------------------------------------------------------------

  function renderStudent() {
    const data = state.studentData;
    if (!data) return;
    const { student, today_tasks, shop_items, coupons, transactions } = data;
    const currency = escapeHtml(state.settings.currency_name);
    const unusedCouponsCount = coupons.filter((c) => c.status !== "used").length;

    appRoot.innerHTML = `
      <header class="topbar">
        <div class="topbar-brand">
          <div class="topbar-avatar">${escapeHtml(student.avatar)}</div>
          <div>
            <h1 class="topbar-title">${escapeHtml(student.name)} 학생의 공간</h1>
            <div class="topbar-sub">${escapeHtml(state.settings.class_title)}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <button type="button" id="btn-student-refresh" class="btn btn-sm btn-outline">새로고침</button>
          <button type="button" id="btn-back-landing" class="btn btn-sm btn-outline">처음으로</button>
        </div>
      </header>

      <nav class="tabs" aria-label="학생 메뉴">
        <button type="button" class="tab-btn ${state.studentTab === "home" ? "active" : ""}" data-student-tab="home">
          🏠 내 홈 (할 일)
        </button>
        <button type="button" class="tab-btn ${state.studentTab === "shop" ? "active" : ""}" data-student-tab="shop">
          🛒 학급 상점
        </button>
        <button type="button" class="tab-btn ${state.studentTab === "coupons" ? "active" : ""}" data-student-tab="coupons">
          🎟️ 내 보관함
          ${unusedCouponsCount > 0 ? `<span class="tab-badge">${unusedCouponsCount}</span>` : ""}
        </button>
        <button type="button" class="tab-btn ${state.studentTab === "history" ? "active" : ""}" data-student-tab="history">
          📒 활동 내역
        </button>
      </nav>

      <main id="student-tab-body"></main>
    `;

    document.getElementById("btn-back-landing").addEventListener("click", goToLanding);
    document.getElementById("btn-student-refresh").addEventListener("click", refreshStudentDashboard);
    appRoot.querySelectorAll("[data-student-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.studentTab = btn.dataset.studentTab;
        renderStudentBody();
        appRoot.querySelectorAll("[data-student-tab]").forEach((b) => {
          b.classList.toggle("active", b.dataset.studentTab === state.studentTab);
        });
      });
    });

    renderStudentBody();
  }

  function renderStudentBody() {
    const body = document.getElementById("student-tab-body");
    const { student, today_tasks, shop_items, coupons, transactions } = state.studentData;
    const currency = escapeHtml(state.settings.currency_name);

    if (state.studentTab === "home") {
      body.innerHTML = `
        <section class="student-hero-grid">
          <div class="stat-card balance-card">
            <div class="stat-label">💰 내 잔액</div>
            <div class="stat-value">${student.balance} ${currency}</div>
            <div class="stat-sub">열심히 모아서 상점을 이용해 보세요!</div>
          </div>

          <div class="stat-card level-card">
            <div class="stat-label">⭐ 내 레벨</div>
            <div class="stat-value">Lv.${student.level}</div>
            <div class="xp-bar-track">
              <div class="xp-bar-fill" style="width: ${student.progress_pct}%"></div>
            </div>
            <div class="stat-sub">
              경험치 ${student.current_level_xp} / ${student.next_level_xp} XP (다음 레벨까지 ${student.xp_to_next} XP)
            </div>
          </div>

          <div class="stat-card role-card">
            <div class="stat-label">🧹 나의 1인 1역</div>
            <div class="stat-value" style="font-size: 1.3rem;">${escapeHtml(student.role_title || "미배정")}</div>
            <div class="stat-sub">${escapeHtml(student.role_desc || "선생님이 곧 역할을 배정해 주실 거예요.")}</div>
          </div>
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">✅ 오늘 할 일</h2>
              <p class="section-desc">내 1인 1역과 선생님이 주신 할 일을 마치고 '완료 요청'을 눌러 주세요.</p>
            </div>
          </div>
          ${
            today_tasks.length === 0
              ? `<div class="empty-state">오늘 등록된 할 일이 없습니다.</div>`
              : `<div class="list-stack">
                  ${today_tasks
                    .map((task) => {
                      const statusMap = {
                        todo: { label: "미완료", cls: "pill-gray" },
                        pending: { label: "선생님 확인 중", cls: "pill-gold" },
                        approved: { label: "완료 & 보상 지급!", cls: "pill-green" },
                        rejected: { label: "다시 확인 필요", cls: "pill-red" },
                      };
                      const st = statusMap[task.status] || statusMap.todo;
                      const canRequest = task.status === "todo" || task.status === "rejected";
                      return `
                        <div class="list-item">
                          <div class="list-item-main">
                            <div class="list-item-title">
                              <span>${escapeHtml(task.title)}</span>
                              <span class="pill pill-gold">+${task.reward} ${currency}</span>
                              <span class="pill ${st.cls}">${st.label}</span>
                            </div>
                            <div class="list-item-desc">${escapeHtml(task.description)}</div>
                            ${
                              task.status === "rejected" && task.teacher_note
                                ? `<div class="note-box">선생님 메모: ${escapeHtml(task.teacher_note)}</div>`
                                : ""
                            }
                          </div>
                          <div class="list-item-actions">
                            ${
                              canRequest
                                ? `<button type="button" class="btn btn-primary btn-sm" data-request-task="${escapeHtml(task.task_key)}">
                                     ${task.status === "rejected" ? "다시 완료 요청" : "완료 요청"}
                                   </button>`
                                : ""
                            }
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      `;

      body.querySelectorAll("[data-request-task]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await api(`/api/students/${student.id}/tasks/request`, {
              method: "POST",
              body: JSON.stringify({ task_key: btn.dataset.requestTask }),
            });
            showToast("선생님께 완료 요청을 보냈어요!", "success");
            await refreshStudentDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
      return;
    }

    if (state.studentTab === "shop") {
      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🛒 학급 상점</h2>
              <p class="section-desc">현재 내 잔액: <strong>${student.balance} ${currency}</strong> (구매한 쿠폰은 '내 보관함'에 저장됩니다)</p>
            </div>
          </div>
          ${
            shop_items.length === 0
              ? `<div class="empty-state">현재 판매 중인 상품이 없습니다.</div>`
              : `<div class="shop-grid">
                  ${shop_items
                    .map((item) => {
                      const soldOut = item.stock !== null && item.stock <= 0;
                      const lackMoney = student.balance < item.price;
                      const disabled = soldOut || lackMoney;
                      const stockText = item.stock === null ? "수량 무제한" : `남은 수량: ${item.stock}개`;
                      return `
                        <div class="shop-card">
                          <div>
                            <div class="shop-icon">${escapeHtml(item.icon)}</div>
                            <div class="shop-title">${escapeHtml(item.name)}</div>
                            <div class="shop-desc">${escapeHtml(item.description)}</div>
                          </div>
                          <div>
                            <div class="topbar-sub" style="margin-bottom: 8px;">${stockText}</div>
                            <div class="shop-footer">
                              <span class="pill pill-gold">${item.price} ${currency}</span>
                              <button type="button" class="btn btn-sm ${disabled ? "btn-outline" : "btn-primary"}"
                                      data-buy-item="${item.id}" ${disabled ? "disabled" : ""}>
                                ${soldOut ? "품절" : lackMoney ? `${currency} 부족` : "구매하기"}
                              </button>
                            </div>
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      `;

      body.querySelectorAll("[data-buy-item]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await api(`/api/students/${student.id}/shop/buy`, {
              method: "POST",
              body: JSON.stringify({ item_id: Number(btn.dataset.buyItem) }),
            });
            showToast("구매 완료! 내 보관함에서 확인하세요.", "success");
            await refreshStudentDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
      return;
    }

    if (state.studentTab === "coupons") {
      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🎟️ 내 보관함 (쿠폰함)</h2>
              <p class="section-desc">쿠폰을 사용할 때 '사용하기'를 누르고 선생님께 보여주세요.</p>
            </div>
          </div>
          ${
            coupons.length === 0
              ? `<div class="empty-state">보관함에 아직 쿠폰이나 물건이 없습니다. 상점에서 구매해 보세요!</div>`
              : `<div class="list-stack">
                  ${coupons
                    .map((c) => {
                      const badge =
                        c.status === "used"
                          ? `<span class="pill pill-gray">사용 완료 (${escapeHtml(c.used_at || "")})</span>`
                          : c.status === "use_requested"
                            ? `<span class="pill pill-gold">선생님 사용 확인 중</span>`
                            : `<span class="pill pill-green">사용 가능</span>`;
                      return `
                        <div class="list-item">
                          <div class="list-item-main">
                            <div class="list-item-title">
                              <span>${escapeHtml(c.item_icon)} ${escapeHtml(c.item_name)}</span>
                              ${badge}
                            </div>
                            <div class="list-item-desc">구매 일시: ${escapeHtml(c.purchased_at)} (${c.price_paid} ${currency})</div>
                          </div>
                          <div class="list-item-actions">
                            ${
                              c.status === "unused"
                                ? `<button type="button" class="btn btn-primary btn-sm" data-use-coupon="${c.id}">사용하기 (요청)</button>`
                                : ""
                            }
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      `;

      body.querySelectorAll("[data-use-coupon]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await api(`/api/students/${student.id}/coupons/${btn.dataset.useCoupon}/request-use`, {
              method: "POST",
            });
            showToast("쿠폰 사용을 요청했어요! 선생님 확인 후 사용 처리됩니다.", "success");
            await refreshStudentDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
      return;
    }

    if (state.studentTab === "history") {
      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">📒 최근 활동 및 화폐 내역</h2>
              <p class="section-desc">화폐 지급·차감·할 일 보상·상점 구매 기록입니다.</p>
            </div>
          </div>
          ${
            transactions.length === 0
              ? `<div class="empty-state">아직 기록된 활동 내역이 없습니다.</div>`
              : `<div class="list-stack">
                  ${transactions
                    .map((tx) => {
                      const isPlus = tx.amount >= 0;
                      return `
                        <div class="list-item">
                          <div class="list-item-main">
                            <div class="list-item-title">
                              <span>${escapeHtml(tx.reason)}</span>
                              ${tx.xp_delta > 0 ? `<span class="pill pill-purple">+${tx.xp_delta} XP</span>` : ""}
                            </div>
                            <div class="list-item-desc">${escapeHtml(tx.created_at)} · 거래 후 잔액 ${tx.balance_after} ${currency}</div>
                          </div>
                          <div class="list-item-actions">
                            <span class="pill ${isPlus ? "pill-green" : "pill-red"}">
                              ${isPlus ? "+" : ""}${tx.amount} ${currency}
                            </span>
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      `;
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering: Teacher View
  // ---------------------------------------------------------------------------

  function renderTeacher() {
    const data = state.teacherData;
    if (!data) return;
    const pendingTasksCount = data.pending_submissions.length;
    const pendingCouponsCount = data.coupons.filter((c) => c.status === "use_requested").length;

    appRoot.innerHTML = `
      <header class="topbar">
        <div class="topbar-brand">
          <div class="topbar-avatar">👩‍🏫</div>
          <div>
            <h1 class="topbar-title">${escapeHtml(state.settings.class_title)} · 교사 관리</h1>
            <div class="topbar-sub">학생 10명의 화폐, 할 일, 1인 1역, 상점을 관리합니다.</div>
          </div>
        </div>
        <div class="topbar-actions">
          <button type="button" id="btn-teacher-refresh" class="btn btn-sm btn-outline">새로고침</button>
          <button type="button" id="btn-teacher-lock" class="btn btn-sm btn-outline">잠그고 나가기</button>
        </div>
      </header>

      <nav class="tabs" aria-label="교사 메뉴">
        <button type="button" class="tab-btn ${state.teacherTab === "students" ? "active" : ""}" data-teacher-tab="students">
          👥 전체 학생 목록
        </button>
        <button type="button" class="tab-btn ${state.teacherTab === "tasks" ? "active" : ""}" data-teacher-tab="tasks">
          ✅ 할 일·승인 관리
          ${pendingTasksCount > 0 ? `<span class="tab-badge">${pendingTasksCount}</span>` : ""}
        </button>
        <button type="button" class="tab-btn ${state.teacherTab === "roles" ? "active" : ""}" data-teacher-tab="roles">
          🧹 1인 1역 관리
        </button>
        <button type="button" class="tab-btn ${state.teacherTab === "shop" ? "active" : ""}" data-teacher-tab="shop">
          🛒 상점·쿠폰 관리
          ${pendingCouponsCount > 0 ? `<span class="tab-badge">${pendingCouponsCount}</span>` : ""}
        </button>
        <button type="button" class="tab-btn ${state.teacherTab === "settings" ? "active" : ""}" data-teacher-tab="settings">
          ⚙️ 학급 설정
        </button>
      </nav>

      <main id="teacher-tab-body"></main>
    `;

    document.getElementById("btn-teacher-refresh").addEventListener("click", refreshTeacherDashboard);
    document.getElementById("btn-teacher-lock").addEventListener("click", async () => {
      await api("/api/teacher/logout", { method: "POST" });
      state.teacherAuthenticated = false;
      await goToLanding();
    });

    appRoot.querySelectorAll("[data-teacher-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.teacherTab = btn.dataset.teacherTab;
        renderTeacher();
      });
    });

    renderTeacherBody();
  }

  function renderTeacherBody() {
    const body = document.getElementById("teacher-tab-body");
    const data = state.teacherData;
    const currency = escapeHtml(state.settings.currency_name);

    if (state.teacherTab === "students") {
      const students = data.students;
      const selectedCount = state.selectedStudentIds.size;
      const allSelected = students.length > 0 && selectedCount === students.length;

      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">👥 전체 학생 목록 및 빠른 화폐 지급·차감</h2>
              <p class="section-desc">학생별 지급/차감 버튼을 누르거나 여러 명을 선택해 한꺼번에 지급할 수 있습니다.</p>
            </div>
            <div class="topbar-actions">
              <button type="button" id="btn-give-all-students" class="btn btn-primary btn-sm">
                ✨ 전체 학생 ${currency} 지급
              </button>
            </div>
          </div>

          <div class="toolbar-box">
            <label style="display: flex; align-items: center; gap: 8px; font-weight: 700; cursor: pointer;">
              <input type="checkbox" id="chk-select-all" ${allSelected ? "checked" : ""} />
              전체 선택 (${selectedCount}/${students.length}명)
            </label>
            <div class="topbar-actions">
              <button type="button" id="btn-batch-give" class="btn btn-success btn-sm" ${selectedCount === 0 ? "disabled" : ""}>
                선택 학생 지급 (+)
              </button>
              <button type="button" id="btn-batch-deduct" class="btn btn-danger btn-sm" ${selectedCount === 0 ? "disabled" : ""}>
                선택 학생 차감 (-)
              </button>
            </div>
          </div>

          <div class="student-row-list">
            ${students
              .map(
                (s) => `
              <div class="student-row">
                <input type="checkbox" class="student-chk" data-student-chk="${s.id}" ${state.selectedStudentIds.has(s.id) ? "checked" : ""} />
                <div class="student-row-identity">
                  <span class="student-row-avatar">${escapeHtml(s.avatar)}</span>
                  <span>${escapeHtml(s.name)}</span>
                </div>
                <div>
                  <span class="pill pill-gold">${s.balance} ${currency}</span>
                </div>
                <div>
                  <span class="pill pill-blue">Lv.${s.level} (${s.xp} XP)</span>
                </div>
                <div class="topbar-sub">
                  🧹 ${escapeHtml(s.role_title || "역할 미배정")}
                </div>
                <div class="student-row-actions">
                  <button type="button" class="btn btn-soft-success btn-sm" data-quick-give="${s.id}">+ 지급</button>
                  <button type="button" class="btn btn-soft-danger btn-sm" data-quick-deduct="${s.id}">- 차감</button>
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">📒 최근 학급 화폐 변동 내역</h2>
            </div>
          </div>
          ${
            data.transactions.length === 0
              ? `<div class="empty-state">아직 화폐 거래 내역이 없습니다.</div>`
              : `<div class="list-stack">
                  ${data.transactions
                    .slice(0, 10)
                    .map((tx) => {
                      const isPlus = tx.amount >= 0;
                      return `
                        <div class="list-item">
                          <div class="list-item-main">
                            <div class="list-item-title">
                              <span>${escapeHtml(tx.student_avatar)} ${escapeHtml(tx.student_name)}</span>
                              <span style="font-weight: 500;">· ${escapeHtml(tx.reason)}</span>
                            </div>
                            <div class="list-item-desc">${escapeHtml(tx.created_at)} · 거래 후 ${tx.balance_after} ${currency}</div>
                          </div>
                          <span class="pill ${isPlus ? "pill-green" : "pill-red"}">
                            ${isPlus ? "+" : ""}${tx.amount} ${currency}
                          </span>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      `;

      document.getElementById("chk-select-all").addEventListener("change", (e) => {
        if (e.target.checked) {
          students.forEach((s) => state.selectedStudentIds.add(s.id));
        } else {
          state.selectedStudentIds.clear();
        }
        renderTeacherBody();
      });

      body.querySelectorAll("[data-student-chk]").forEach((chk) => {
        chk.addEventListener("change", () => {
          const sid = Number(chk.dataset.studentChk);
          if (chk.checked) state.selectedStudentIds.add(sid);
          else state.selectedStudentIds.delete(sid);
          renderTeacherBody();
        });
      });

      document.getElementById("btn-give-all-students").addEventListener("click", () => {
        openCurrencyModal(
          students.map((s) => s.id),
          "give"
        );
      });

      document.getElementById("btn-batch-give").addEventListener("click", () => {
        openCurrencyModal([...state.selectedStudentIds], "give");
      });

      document.getElementById("btn-batch-deduct").addEventListener("click", () => {
        openCurrencyModal([...state.selectedStudentIds], "deduct");
      });

      body.querySelectorAll("[data-quick-give]").forEach((btn) => {
        btn.addEventListener("click", () => openCurrencyModal([Number(btn.dataset.quickGive)], "give"));
      });

      body.querySelectorAll("[data-quick-deduct]").forEach((btn) => {
        btn.addEventListener("click", () => openCurrencyModal([Number(btn.dataset.quickDeduct)], "deduct"));
      });
      return;
    }

    if (state.teacherTab === "tasks") {
      const pending = data.pending_submissions;
      const tasks = data.tasks;
      const students = data.students;

      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🔔 할 일 완료 요청 승인 대기 (${pending.length}건)</h2>
              <p class="section-desc">승인하면 설정된 ${currency}와 동일 경험치(XP)가 자동 지급됩니다.</p>
            </div>
            ${
              pending.length > 0
                ? `<button type="button" id="btn-approve-all" class="btn btn-success btn-sm">전체 일괄 승인</button>`
                : ""
            }
          </div>
          ${
            pending.length === 0
              ? `<div class="empty-state">현재 승인 대기 중인 할 일 요청이 없습니다.</div>`
              : `<div class="list-stack">
                  ${pending
                    .map(
                      (sub) => `
                    <div class="list-item">
                      <div class="list-item-main">
                        <div class="list-item-title">
                          <span>${escapeHtml(sub.student_avatar)} ${escapeHtml(sub.student_name)}</span>
                          <span>· ${escapeHtml(sub.task_title)}</span>
                          <span class="pill pill-gold">+${sub.reward} ${currency}</span>
                        </div>
                        <div class="list-item-desc">요청 시각: ${escapeHtml(sub.requested_at)}</div>
                      </div>
                      <div class="list-item-actions">
                        <button type="button" class="btn btn-success btn-sm" data-approve-sub="${sub.id}">승인</button>
                        <button type="button" class="btn btn-soft-danger btn-sm" data-reject-sub="${sub.id}">반려</button>
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">➕ 오늘 할 일(미션) 추가</h2>
              <p class="section-desc">학생 화면의 '오늘 할 일'에 표시할 미션을 등록합니다.</p>
            </div>
          </div>
          <form id="create-task-form">
            <div class="form-grid">
              <div class="field">
                <label for="task-title">할 일 제목</label>
                <input id="task-title" class="input" type="text" placeholder="예: 수학 익힘책 24쪽 풀기" required />
              </div>
              <div class="field">
                <label for="task-reward">보상 (${currency})</label>
                <input id="task-reward" class="input" type="number" min="1" value="15" required />
              </div>
              <div class="field">
                <label for="task-target">대상 학생</label>
                <select id="task-target" class="input">
                  <option value="all">전체 학생 (10명)</option>
                  ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label for="task-daily">반복 여부</label>
                <select id="task-daily" class="input">
                  <option value="0">오늘 하루만</option>
                  <option value="1">매일 반복</option>
                </select>
              </div>
            </div>
            <div class="field" style="margin-top: 10px;">
              <label for="task-desc">설명 (선택)</label>
              <input id="task-desc" class="input" type="text" placeholder="학생들에게 안내할 간단한 설명" />
            </div>
            <div style="margin-top: 12px;">
              <button type="submit" class="btn btn-primary">할 일 등록하기</button>
            </div>
          </form>
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">📋 등록된 할 일 목록</h2>
            </div>
          </div>
          ${
            tasks.length === 0
              ? `<div class="empty-state">등록된 할 일이 없습니다.</div>`
              : `<div class="list-stack">
                  ${tasks
                    .map(
                      (t) => `
                    <div class="list-item">
                      <div class="list-item-main">
                        <div class="list-item-title">
                          <span>${escapeHtml(t.title)}</span>
                          <span class="pill pill-gold">+${t.reward} ${currency}</span>
                          <span class="pill ${t.is_daily ? "pill-blue" : "pill-gray"}">${t.is_daily ? "매일 반복" : escapeHtml(t.task_date)}</span>
                          <span class="pill pill-purple">${t.target_student_name ? escapeHtml(t.target_student_name) : "전체 학생"}</span>
                        </div>
                        <div class="list-item-desc">${escapeHtml(t.description || "설명 없음")}</div>
                      </div>
                      <div class="list-item-actions">
                        <button type="button" class="btn btn-outline btn-sm" data-delete-task="${t.id}">삭제</button>
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </section>
      `;

      const approveAllBtn = document.getElementById("btn-approve-all");
      if (approveAllBtn) {
        approveAllBtn.addEventListener("click", async () => {
          try {
            const res = await api("/api/teacher/submissions/approve-all", { method: "POST" });
            showToast(`${res.approved_count}건을 일괄 승인했습니다.`, "success");
            await refreshTeacherDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }

      body.querySelectorAll("[data-approve-sub]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await api(`/api/teacher/submissions/${btn.dataset.approveSub}/review`, {
              method: "POST",
              body: JSON.stringify({ action: "approve" }),
            });
            showToast("승인 및 보상 지급이 완료되었습니다!", "success");
            await refreshTeacherDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      body.querySelectorAll("[data-reject-sub]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const note = window.prompt("반려 사유를 입력하세요 (선택):", "한 번 더 확인 후 다시 요청해 주세요.");
          if (note === null) return;
          try {
            await api(`/api/teacher/submissions/${btn.dataset.rejectSub}/review`, {
              method: "POST",
              body: JSON.stringify({ action: "reject", note }),
            });
            showToast("요청을 반려했습니다.", "info");
            await refreshTeacherDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      document.getElementById("create-task-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await api("/api/teacher/tasks", {
            method: "POST",
            body: JSON.stringify({
              title: document.getElementById("task-title").value.trim(),
              description: document.getElementById("task-desc").value.trim(),
              reward: Number(document.getElementById("task-reward").value),
              target_student_id: document.getElementById("task-target").value,
              is_daily: document.getElementById("task-daily").value === "1",
            }),
          });
          showToast("새 할 일을 등록했습니다.", "success");
          await refreshTeacherDashboard();
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      body.querySelectorAll("[data-delete-task]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await api(`/api/teacher/tasks/${btn.dataset.deleteTask}`, { method: "DELETE" });
            showToast("할 일을 삭제했습니다.", "info");
            await refreshTeacherDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
      return;
    }

    if (state.teacherTab === "roles") {
      const rowsSource = state.randomRolePreview
        ? state.randomRolePreview.map((p) => ({
            id: p.student_id,
            name: p.name,
            avatar: p.avatar,
            role_title: p.role_title,
            role_desc: p.role_desc,
          }))
        : data.students;

      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🧹 1인 1역 역할 배정</h2>
              <p class="section-desc">
                학생별 역할을 직접 입력하거나, '랜덤 추천'으로 섞은 뒤 확정 저장할 수 있습니다. (1일 완료 보상: ${state.settings.role_daily_reward} ${currency})
              </p>
            </div>
            <div class="topbar-actions">
              <button type="button" id="btn-random-roles" class="btn btn-outline btn-sm">🎲 랜덤 추천 섞기</button>
              ${
                state.randomRolePreview
                  ? `<button type="button" id="btn-cancel-random" class="btn btn-outline btn-sm">추천 취소</button>`
                  : ""
              }
            </div>
          </div>

          ${
            state.randomRolePreview
              ? `<div class="toolbar-box">
                   <span>🎲 <strong>랜덤 추천 결과 미리보기</strong>입니다. 아래 내용을 확인하거나 다듬은 뒤 '배정 확정 저장'을 눌러주세요.</span>
                 </div>`
              : ""
          }

          <form id="roles-form">
            <div class="list-stack">
              ${rowsSource
                .map(
                  (s) => `
                <div class="role-edit-grid" data-role-row="${s.id}">
                  <div style="font-weight: 800;">${escapeHtml(s.avatar)} ${escapeHtml(s.name)}</div>
                  <input type="text" class="input role-title-input" value="${escapeHtml(s.role_title)}" placeholder="역할 이름 (예: 칠판 지킴이)" />
                  <input type="text" class="input role-desc-input" value="${escapeHtml(s.role_desc)}" placeholder="역할 설명" />
                </div>
              `
                )
                .join("")}
            </div>
            <div style="margin-top: 14px; display: flex; justify-content: flex-end;">
              <button type="submit" class="btn btn-primary">
                ${state.randomRolePreview ? "추천 결과 배정 확정 저장" : "1인 1역 저장하기"}
              </button>
            </div>
          </form>
        </section>
      `;

      document.getElementById("btn-random-roles").addEventListener("click", async () => {
        try {
          const res = await api("/api/teacher/roles/random-preview");
          state.randomRolePreview = res.preview;
          renderTeacherBody();
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      const cancelBtn = document.getElementById("btn-cancel-random");
      if (cancelBtn) {
        cancelBtn.addEventListener("click", () => {
          state.randomRolePreview = null;
          renderTeacherBody();
        });
      }

      document.getElementById("roles-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const assignments = [];
        body.querySelectorAll("[data-role-row]").forEach((row) => {
          assignments.push({
            student_id: Number(row.dataset.roleRow),
            role_title: row.querySelector(".role-title-input").value.trim(),
            role_desc: row.querySelector(".role-desc-input").value.trim(),
          });
        });
        try {
          await api("/api/teacher/roles", {
            method: "PUT",
            body: JSON.stringify({ assignments }),
          });
          state.randomRolePreview = null;
          showToast("1인 1역 배정이 저장되었습니다!", "success");
          await refreshTeacherDashboard();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
      return;
    }

    if (state.teacherTab === "shop") {
      const coupons = data.coupons;
      const items = data.shop_items;
      const editing = state.editingShopItem;

      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🎟️ 학생 쿠폰 사용 확인</h2>
              <p class="section-desc">학생이 사용 요청한 쿠폰이나 보여준 미사용 쿠폰을 '사용 완료' 처리합니다.</p>
            </div>
          </div>
          ${
            coupons.length === 0
              ? `<div class="empty-state">학생들이 아직 구매한 쿠폰이 없습니다.</div>`
              : `<div class="list-stack">
                  ${coupons
                    .map((c) => {
                      const statusPill =
                        c.status === "use_requested"
                          ? `<span class="pill pill-gold">사용 요청 중</span>`
                          : c.status === "unused"
                            ? `<span class="pill pill-green">미사용 보유</span>`
                            : `<span class="pill pill-gray">사용 완료 (${escapeHtml(c.used_at || "")})</span>`;
                      return `
                        <div class="list-item">
                          <div class="list-item-main">
                            <div class="list-item-title">
                              <span>${escapeHtml(c.student_avatar)} ${escapeHtml(c.student_name)}</span>
                              <span>· ${escapeHtml(c.item_icon)} ${escapeHtml(c.item_name)}</span>
                              ${statusPill}
                            </div>
                            <div class="list-item-desc">구매 일시: ${escapeHtml(c.purchased_at)}</div>
                          </div>
                          <div class="list-item-actions">
                            ${
                              c.status !== "used"
                                ? `<button type="button" class="btn btn-success btn-sm" data-complete-coupon="${c.id}">사용 완료 처리</button>`
                                : ""
                            }
                          </div>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">${editing ? "✏️ 상점 상품 수정" : "➕ 상점 상품 추가"}</h2>
            </div>
            ${editing ? `<button type="button" id="btn-cancel-edit-item" class="btn btn-outline btn-sm">수정 취소</button>` : ""}
          </div>
          <form id="shop-item-form">
            <div class="form-grid">
              <div class="field">
                <label for="item-icon">아이콘(이모지)</label>
                <input id="item-icon" class="input" type="text" value="${escapeHtml(editing ? editing.icon : "🎁")}" maxlength="4" />
              </div>
              <div class="field">
                <label for="item-name">상품/쿠폰 이름</label>
                <input id="item-name" class="input" type="text" value="${escapeHtml(editing ? editing.name : "")}" placeholder="예: 짝꿍 선택권" required />
              </div>
              <div class="field">
                <label for="item-price">가격 (${currency})</label>
                <input id="item-price" class="input" type="number" min="1" value="${editing ? editing.price : 30}" required />
              </div>
              <div class="field">
                <label for="item-stock">재고 수량 (비우면 무제한)</label>
                <input id="item-stock" class="input" type="number" min="0" value="${editing && editing.stock !== null ? editing.stock : ""}" placeholder="무제한" />
              </div>
            </div>
            <div class="field" style="margin-top: 10px;">
              <label for="item-desc">설명</label>
              <input id="item-desc" class="input" type="text" value="${escapeHtml(editing ? editing.description : "")}" placeholder="상품에 대한 간단한 설명" />
            </div>
            <div style="margin-top: 12px; display: flex; align-items: center; gap: 14px;">
              <label style="display: flex; align-items: center; gap: 6px; font-weight: 700;">
                <input id="item-active" type="checkbox" ${!editing || editing.is_active ? "checked" : ""} />
                학생 상점에 노출(판매 중)
              </label>
              <button type="submit" class="btn btn-primary">${editing ? "수정 저장" : "상품 등록"}</button>
            </div>
          </form>
        </section>

        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">🏪 등록된 상점 상품 (${items.length}개)</h2>
            </div>
          </div>
          <div class="list-stack">
            ${items
              .map(
                (item) => `
              <div class="list-item">
                <div class="list-item-main">
                  <div class="list-item-title">
                    <span>${escapeHtml(item.icon)} ${escapeHtml(item.name)}</span>
                    <span class="pill pill-gold">${item.price} ${currency}</span>
                    <span class="pill pill-blue">${item.stock === null ? "무제한" : `재고 ${item.stock}개`}</span>
                    <span class="pill ${item.is_active ? "pill-green" : "pill-gray"}">${item.is_active ? "판매 중" : "숨김"}</span>
                  </div>
                  <div class="list-item-desc">${escapeHtml(item.description)}</div>
                </div>
                <div class="list-item-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-edit-item="${item.id}">수정</button>
                  <button type="button" class="btn btn-soft-danger btn-sm" data-delete-item="${item.id}">삭제</button>
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        </section>
      `;

      body.querySelectorAll("[data-complete-coupon]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await api(`/api/teacher/coupons/${btn.dataset.completeCoupon}/complete`, { method: "POST" });
            showToast("쿠폰 사용 완료 처리되었습니다.", "success");
            await refreshTeacherDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      const cancelEditBtn = document.getElementById("btn-cancel-edit-item");
      if (cancelEditBtn) {
        cancelEditBtn.addEventListener("click", () => {
          state.editingShopItem = null;
          renderTeacherBody();
        });
      }

      document.getElementById("shop-item-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const stockVal = document.getElementById("item-stock").value.trim();
        const payload = {
          icon: document.getElementById("item-icon").value.trim() || "🎁",
          name: document.getElementById("item-name").value.trim(),
          price: Number(document.getElementById("item-price").value),
          stock: stockVal === "" ? null : Number(stockVal),
          description: document.getElementById("item-desc").value.trim(),
          is_active: document.getElementById("item-active").checked,
        };
        try {
          if (state.editingShopItem) {
            await api(`/api/teacher/shop/items/${state.editingShopItem.id}`, {
              method: "PUT",
              body: JSON.stringify(payload),
            });
            state.editingShopItem = null;
            showToast("상품 정보를 수정했습니다.", "success");
          } else {
            await api("/api/teacher/shop/items", {
              method: "POST",
              body: JSON.stringify(payload),
            });
            showToast("새 상품을 등록했습니다.", "success");
          }
          await refreshTeacherDashboard();
        } catch (err) {
          showToast(err.message, "error");
        }
      });

      body.querySelectorAll("[data-edit-item]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.editingShopItem = items.find((i) => i.id === Number(btn.dataset.editItem)) || null;
          renderTeacherBody();
        });
      });

      body.querySelectorAll("[data-delete-item]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!window.confirm("이 상품을 상점에서 삭제할까요?")) return;
          try {
            await api(`/api/teacher/shop/items/${btn.dataset.deleteItem}`, { method: "DELETE" });
            showToast("상품을 삭제했습니다.", "info");
            await refreshTeacherDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
      return;
    }

    if (state.teacherTab === "settings") {
      const students = data.students;
      body.innerHTML = `
        <section class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">⚙️ 학급 및 화폐 설정</h2>
              <p class="section-desc">학급 이름, 화폐 단위 이름, 교사 PIN 및 학생 10명의 이름을 수정합니다.</p>
            </div>
          </div>
          <form id="settings-form">
            <div class="form-grid">
              <div class="field">
                <label for="set-class-title">학급 이름</label>
                <input id="set-class-title" class="input" type="text" value="${escapeHtml(state.settings.class_title)}" required />
              </div>
              <div class="field">
                <label for="set-currency-name">화폐 단위 이름</label>
                <input id="set-currency-name" class="input" type="text" value="${escapeHtml(state.settings.currency_name)}" required />
              </div>
              <div class="field">
                <label for="set-role-reward">1인 1역 1일 기본 보상</label>
                <input id="set-role-reward" class="input" type="number" min="1" value="${state.settings.role_daily_reward}" required />
              </div>
              <div class="field">
                <label for="set-new-pin">새 교사 4자리 PIN (변경 시만 입력)</label>
                <input id="set-new-pin" class="input" type="password" inputmode="numeric" maxlength="4" placeholder="변경 안 함" />
              </div>
            </div>

            <h3 class="section-title" style="margin: 20px 0 10px;">학생 이름·아바타 관리 (10명)</h3>
            <div class="form-grid">
              ${students
                .map(
                  (s, idx) => `
                <div class="list-item" style="padding: 10px;" data-setting-student="${s.id}">
                  <span style="font-weight: 800; width: 28px;">${idx + 1}.</span>
                  <input type="text" class="input set-stu-avatar" value="${escapeHtml(s.avatar)}" maxlength="4" style="width: 56px; text-align: center;" />
                  <input type="text" class="input set-stu-name" value="${escapeHtml(s.name)}" style="flex: 1;" required />
                </div>
              `
                )
                .join("")}
            </div>

            <div style="margin-top: 16px; display: flex; justify-content: flex-end;">
              <button type="submit" class="btn btn-primary">설정 저장하기</button>
            </div>
          </form>
        </section>
      `;

      document.getElementById("settings-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const studentUpdates = [];
        body.querySelectorAll("[data-setting-student]").forEach((row) => {
          studentUpdates.push({
            id: Number(row.dataset.settingStudent),
            avatar: row.querySelector(".set-stu-avatar").value.trim(),
            name: row.querySelector(".set-stu-name").value.trim(),
          });
        });

        try {
          await api("/api/teacher/settings", {
            method: "PUT",
            body: JSON.stringify({
              class_title: document.getElementById("set-class-title").value.trim(),
              currency_name: document.getElementById("set-currency-name").value.trim(),
              role_daily_reward: Number(document.getElementById("set-role-reward").value),
              new_pin: document.getElementById("set-new-pin").value.trim(),
              students: studentUpdates,
            }),
          });
          showToast("학급 설정이 저장되었습니다!", "success");
          await refreshTeacherDashboard();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }
  }

  function render() {
    if (state.view === "student") {
      renderStudent();
    } else if (state.view === "teacher") {
      renderTeacher();
    } else {
      renderLanding();
    }
  }

  async function init() {
    try {
      await loadBootstrap();
      render();
    } catch (err) {
      appRoot.innerHTML = `<div class="empty-state">앱을 불러오는 중 오류가 발생했습니다: ${escapeHtml(err.message)}</div>`;
    }
  }

  init();
})();
