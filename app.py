"""Flask web server and REST API for the 6th-grade Class Management Web App."""

from __future__ import annotations

import os
from functools import wraps
from typing import Any, Callable

from flask import Flask, jsonify, render_template, request, session

from db import (
    DEFAULT_DB_PATH,
    apply_currency_change,
    build_random_role_assignments,
    get_connection,
    get_settings,
    get_student_today_tasks,
    init_db,
    now_str,
    serialize_student,
    today_str,
    verify_teacher_pin,
)


def create_app(db_path: str | None = None) -> Flask:
    """Create and configure the Flask application."""
    app = Flask(__name__)
    app.secret_key = os.environ.get("CLASS_APP_SECRET", "class-management-6th-grade-local-key")
    app.config["DB_PATH"] = db_path or os.environ.get("CLASS_APP_DB", DEFAULT_DB_PATH)

    init_db(app.config["DB_PATH"])

    def require_teacher(fn: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            if not session.get("teacher_authenticated"):
                return jsonify({"error": "교사 PIN 인증이 필요합니다."}), 401
            return fn(*args, **kwargs)

        return wrapper

    @app.route("/")
    def index() -> str:
        return render_template("index.html")

    @app.route("/api/bootstrap", methods=["GET"])
    def api_bootstrap() -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            settings = get_settings(conn)
            rows = conn.execute("SELECT * FROM students ORDER BY id").fetchall()
            students = [serialize_student(r) for r in rows]
        return jsonify(
            {
                "settings": settings,
                "students": students,
                "teacher_authenticated": bool(session.get("teacher_authenticated")),
            }
        )

    @app.route("/api/teacher/verify-pin", methods=["POST"])
    def api_verify_pin() -> Any:
        data = request.get_json(silent=True) or {}
        pin = str(data.get("pin", "")).strip()
        with get_connection(app.config["DB_PATH"]) as conn:
            if not verify_teacher_pin(conn, pin):
                return jsonify({"error": "비밀번호(PIN)가 올바르지 않습니다."}), 403
        session["teacher_authenticated"] = True
        return jsonify({"ok": True})

    @app.route("/api/teacher/logout", methods=["POST"])
    def api_teacher_logout() -> Any:
        session.pop("teacher_authenticated", None)
        return jsonify({"ok": True})

    # ------------------------------------------------------------------
    # Student endpoints
    # ------------------------------------------------------------------

    @app.route("/api/students/<int:student_id>/dashboard", methods=["GET"])
    def api_student_dashboard(student_id: int) -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            row = conn.execute("SELECT * FROM students WHERE id = ?", (student_id,)).fetchone()
            if row is None:
                return jsonify({"error": "학생을 찾을 수 없습니다."}), 404

            settings = get_settings(conn)
            today_tasks = get_student_today_tasks(conn, student_id)
            shop_rows = conn.execute(
                "SELECT * FROM shop_items WHERE is_active = 1 ORDER BY price ASC, id ASC"
            ).fetchall()
            coupon_rows = conn.execute(
                """
                SELECT * FROM student_coupons
                WHERE student_id = ?
                ORDER BY
                    CASE status WHEN 'use_requested' THEN 0 WHEN 'unused' THEN 1 ELSE 2 END,
                    id DESC
                """,
                (student_id,),
            ).fetchall()
            tx_rows = conn.execute(
                """
                SELECT * FROM transactions
                WHERE student_id = ?
                ORDER BY id DESC
                LIMIT 30
                """,
                (student_id,),
            ).fetchall()

        return jsonify(
            {
                "settings": settings,
                "student": serialize_student(row),
                "today_tasks": today_tasks,
                "shop_items": [dict(r) for r in shop_rows],
                "coupons": [dict(r) for r in coupon_rows],
                "transactions": [dict(r) for r in tx_rows],
            }
        )

    @app.route("/api/students/<int:student_id>/tasks/request", methods=["POST"])
    def api_student_request_task(student_id: int) -> Any:
        data = request.get_json(silent=True) or {}
        task_key = str(data.get("task_key", "")).strip()
        if not task_key:
            return jsonify({"error": "할 일 정보가 필요합니다."}), 400

        work_date = today_str()
        with get_connection(app.config["DB_PATH"]) as conn:
            try:
                tasks = get_student_today_tasks(conn, student_id, work_date)
            except ValueError as exc:
                return jsonify({"error": str(exc)}), 404

            target_task = next((t for t in tasks if t["task_key"] == task_key), None)
            if target_task is None:
                return jsonify({"error": "오늘 할 일 목록에서 찾을 수 없습니다."}), 404

            existing = conn.execute(
                """
                SELECT * FROM task_submissions
                WHERE student_id = ? AND task_key = ? AND work_date = ?
                """,
                (student_id, task_key, work_date),
            ).fetchone()

            if existing:
                if existing["status"] == "approved":
                    return jsonify({"error": "이미 오늘 완료 승인된 할 일입니다."}), 400
                if existing["status"] == "pending":
                    return jsonify({"error": "이미 선생님 확인을 기다리는 중입니다."}), 400
                conn.execute(
                    """
                    UPDATE task_submissions
                    SET status = 'pending', task_title = ?, reward = ?, teacher_note = '',
                        requested_at = ?, reviewed_at = NULL
                    WHERE id = ?
                    """,
                    (target_task["title"], target_task["reward"], now_str(), existing["id"]),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO task_submissions
                        (student_id, task_key, task_title, reward, work_date, status, requested_at)
                    VALUES (?, ?, ?, ?, ?, 'pending', ?)
                    """,
                    (student_id, task_key, target_task["title"], target_task["reward"], work_date, now_str()),
                )

        return jsonify({"ok": True})

    @app.route("/api/students/<int:student_id>/shop/buy", methods=["POST"])
    def api_student_buy_item(student_id: int) -> Any:
        data = request.get_json(silent=True) or {}
        item_id = data.get("item_id")
        if not item_id:
            return jsonify({"error": "구매할 상품을 선택해주세요."}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            item = conn.execute("SELECT * FROM shop_items WHERE id = ?", (item_id,)).fetchone()
            if item is None or not item["is_active"]:
                return jsonify({"error": "현재 판매 중인 상품이 아닙니다."}), 404

            if item["stock"] is not None and int(item["stock"]) <= 0:
                return jsonify({"error": "품절된 상품입니다."}), 400

            try:
                updated_student = apply_currency_change(
                    conn,
                    student_id=student_id,
                    amount=-int(item["price"]),
                    reason=f"상점 구매: {item['name']}",
                    tx_type="purchase",
                )
            except ValueError as exc:
                return jsonify({"error": str(exc)}), 400

            if item["stock"] is not None:
                conn.execute(
                    "UPDATE shop_items SET stock = stock - 1 WHERE id = ?",
                    (item_id,),
                )

            conn.execute(
                """
                INSERT INTO student_coupons
                    (student_id, shop_item_id, item_name, item_icon, price_paid, status, purchased_at)
                VALUES (?, ?, ?, ?, ?, 'unused', ?)
                """,
                (student_id, item["id"], item["name"], item["icon"], item["price"], now_str()),
            )

        return jsonify({"ok": True, "student": updated_student})

    @app.route("/api/students/<int:student_id>/coupons/<int:coupon_id>/request-use", methods=["POST"])
    def api_student_request_coupon(student_id: int, coupon_id: int) -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            coupon = conn.execute(
                "SELECT * FROM student_coupons WHERE id = ? AND student_id = ?",
                (coupon_id, student_id),
            ).fetchone()
            if coupon is None:
                return jsonify({"error": "보관함에서 쿠폰을 찾을 수 없습니다."}), 404
            if coupon["status"] == "used":
                return jsonify({"error": "이미 사용 완료된 쿠폰입니다."}), 400
            if coupon["status"] == "use_requested":
                return jsonify({"error": "이미 사용 요청 중입니다."}), 400

            conn.execute(
                "UPDATE student_coupons SET status = 'use_requested' WHERE id = ?",
                (coupon_id,),
            )

        return jsonify({"ok": True})

    # ------------------------------------------------------------------
    # Teacher endpoints
    # ------------------------------------------------------------------

    @app.route("/api/teacher/dashboard", methods=["GET"])
    @require_teacher
    def api_teacher_dashboard() -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            settings = get_settings(conn)
            students = [
                serialize_student(r)
                for r in conn.execute("SELECT * FROM students ORDER BY id").fetchall()
            ]
            pending_subs = conn.execute(
                """
                SELECT ts.*, s.name AS student_name, s.avatar AS student_avatar
                FROM task_submissions ts
                JOIN students s ON s.id = ts.student_id
                WHERE ts.status = 'pending'
                ORDER BY ts.requested_at ASC
                """
            ).fetchall()
            tasks = conn.execute(
                """
                SELECT t.*, s.name AS target_student_name
                FROM tasks t
                LEFT JOIN students s ON s.id = t.target_student_id
                WHERE t.is_active = 1
                ORDER BY t.is_daily DESC, t.id DESC
                """
            ).fetchall()
            shop_items = conn.execute(
                "SELECT * FROM shop_items ORDER BY is_active DESC, id ASC"
            ).fetchall()
            coupons = conn.execute(
                """
                SELECT c.*, s.name AS student_name, s.avatar AS student_avatar
                FROM student_coupons c
                JOIN students s ON s.id = c.student_id
                ORDER BY
                    CASE c.status WHEN 'use_requested' THEN 0 WHEN 'unused' THEN 1 ELSE 2 END,
                    c.id DESC
                LIMIT 100
                """
            ).fetchall()
            transactions = conn.execute(
                """
                SELECT tx.*, s.name AS student_name, s.avatar AS student_avatar
                FROM transactions tx
                JOIN students s ON s.id = tx.student_id
                ORDER BY tx.id DESC
                LIMIT 40
                """
            ).fetchall()

        return jsonify(
            {
                "settings": settings,
                "students": students,
                "pending_submissions": [dict(r) for r in pending_subs],
                "tasks": [dict(r) for r in tasks],
                "shop_items": [dict(r) for r in shop_items],
                "coupons": [dict(r) for r in coupons],
                "transactions": [dict(r) for r in transactions],
            }
        )

    @app.route("/api/teacher/currency", methods=["POST"])
    @require_teacher
    def api_teacher_currency() -> Any:
        data = request.get_json(silent=True) or {}
        student_ids = data.get("student_ids") or []
        mode = str(data.get("mode", "give")).strip()
        reason = str(data.get("reason", "")).strip()

        try:
            amount = int(data.get("amount", 0))
        except (TypeError, ValueError):
            return jsonify({"error": "올바른 숫자를 입력해주세요."}), 400

        if not student_ids:
            return jsonify({"error": "대상 학생을 1명 이상 선택해주세요."}), 400
        if amount <= 0:
            return jsonify({"error": "금액은 1 이상의 숫자여야 합니다."}), 400
        if mode not in ("give", "deduct"):
            return jsonify({"error": "올바른 지급/차감 구분이 아닙니다."}), 400

        signed_amount = amount if mode == "give" else -amount
        default_reason = "교사 지급" if mode == "give" else "교사 차감"
        final_reason = reason or default_reason

        updated_students: list[dict[str, Any]] = []
        with get_connection(app.config["DB_PATH"]) as conn:
            try:
                for sid in student_ids:
                    updated = apply_currency_change(
                        conn,
                        student_id=int(sid),
                        amount=signed_amount,
                        reason=final_reason,
                        tx_type=mode,
                    )
                    updated_students.append(updated)
            except ValueError as exc:
                return jsonify({"error": str(exc)}), 400

        return jsonify({"ok": True, "students": updated_students})

    def _approve_submission_row(conn: Any, sub: Any) -> None:
        conn.execute(
            "UPDATE task_submissions SET status = 'approved', reviewed_at = ? WHERE id = ?",
            (now_str(), sub["id"]),
        )
        apply_currency_change(
            conn,
            student_id=sub["student_id"],
            amount=int(sub["reward"]),
            reason=f"할 일 완료: {sub['task_title']}",
            tx_type="task_reward",
        )

    @app.route("/api/teacher/submissions/<int:sub_id>/review", methods=["POST"])
    @require_teacher
    def api_teacher_review_submission(sub_id: int) -> Any:
        data = request.get_json(silent=True) or {}
        action = str(data.get("action", "")).strip()
        note = str(data.get("note", "")).strip()

        if action not in ("approve", "reject"):
            return jsonify({"error": "승인 또는 반려를 선택해주세요."}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            sub = conn.execute("SELECT * FROM task_submissions WHERE id = ?", (sub_id,)).fetchone()
            if sub is None:
                return jsonify({"error": "요청 내역을 찾을 수 없습니다."}), 404
            if sub["status"] != "pending":
                return jsonify({"error": "이미 처리된 요청입니다."}), 400

            if action == "approve":
                _approve_submission_row(conn, sub)
            else:
                conn.execute(
                    """
                    UPDATE task_submissions
                    SET status = 'rejected', teacher_note = ?, reviewed_at = ?
                    WHERE id = ?
                    """,
                    (note or "다시 확인 후 요청해 주세요.", now_str(), sub_id),
                )

        return jsonify({"ok": True})

    @app.route("/api/teacher/submissions/approve-all", methods=["POST"])
    @require_teacher
    def api_teacher_approve_all() -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            subs = conn.execute(
                "SELECT * FROM task_submissions WHERE status = 'pending' ORDER BY id ASC"
            ).fetchall()
            for sub in subs:
                _approve_submission_row(conn, sub)
        return jsonify({"ok": True, "approved_count": len(subs)})

    @app.route("/api/teacher/tasks", methods=["POST"])
    @require_teacher
    def api_teacher_create_task() -> Any:
        data = request.get_json(silent=True) or {}
        title = str(data.get("title", "")).strip()
        description = str(data.get("description", "")).strip()
        is_daily = 1 if data.get("is_daily") else 0
        raw_target = data.get("target_student_id")
        target_student_id = int(raw_target) if raw_target not in (None, "", "all") else None

        try:
            reward = int(data.get("reward", 10))
        except (TypeError, ValueError):
            return jsonify({"error": "보상 금액을 숫자로 입력해주세요."}), 400

        if not title:
            return jsonify({"error": "할 일 제목을 입력해주세요."}), 400
        if reward <= 0:
            return jsonify({"error": "보상 금액은 1 이상이어야 합니다."}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            if target_student_id is not None:
                exists = conn.execute("SELECT id FROM students WHERE id = ?", (target_student_id,)).fetchone()
                if exists is None:
                    return jsonify({"error": "지정한 학생을 찾을 수 없습니다."}), 404

            conn.execute(
                """
                INSERT INTO tasks
                    (title, description, reward, target_student_id, task_date, is_daily, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (title, description, reward, target_student_id, today_str(), is_daily, now_str()),
            )

        return jsonify({"ok": True})

    @app.route("/api/teacher/tasks/<int:task_id>", methods=["DELETE"])
    @require_teacher
    def api_teacher_delete_task(task_id: int) -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            conn.execute("UPDATE tasks SET is_active = 0 WHERE id = ?", (task_id,))
        return jsonify({"ok": True})

    @app.route("/api/teacher/roles", methods=["PUT"])
    @require_teacher
    def api_teacher_update_roles() -> Any:
        data = request.get_json(silent=True) or {}
        assignments = data.get("assignments") or []
        if not assignments:
            return jsonify({"error": "배정할 역할 정보가 없습니다."}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            for item in assignments:
                sid = int(item["student_id"])
                role_title = str(item.get("role_title", "")).strip()
                role_desc = str(item.get("role_desc", "")).strip()
                conn.execute(
                    "UPDATE students SET role_title = ?, role_desc = ? WHERE id = ?",
                    (role_title, role_desc, sid),
                )

        return jsonify({"ok": True})

    @app.route("/api/teacher/roles/random-preview", methods=["GET"])
    @require_teacher
    def api_teacher_random_roles_preview() -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            preview = build_random_role_assignments(conn)
        return jsonify({"preview": preview})

    def _parse_shop_payload(data: dict[str, Any]) -> tuple[str, str, int, int | None, str, int]:
        name = str(data.get("name", "")).strip()
        description = str(data.get("description", "")).strip()
        icon = str(data.get("icon", "🎁")).strip() or "🎁"
        is_active = 1 if data.get("is_active", True) else 0

        try:
            price = int(data.get("price", 0))
        except (TypeError, ValueError) as exc:
            raise ValueError("가격은 숫자로 입력해주세요.") from exc

        raw_stock = data.get("stock")
        if raw_stock in (None, ""):
            stock: int | None = None
        else:
            try:
                stock = int(raw_stock)
            except (TypeError, ValueError) as exc:
                raise ValueError("수량은 숫자이거나 비워두어야 합니다.") from exc
            if stock < 0:
                raise ValueError("수량은 0 이상이어야 합니다.")

        if not name:
            raise ValueError("상품 이름을 입력해주세요.")
        if price <= 0:
            raise ValueError("가격은 1 이상이어야 합니다.")

        return name, description, price, stock, icon, is_active

    @app.route("/api/teacher/shop/items", methods=["POST"])
    @require_teacher
    def api_teacher_create_shop_item() -> Any:
        data = request.get_json(silent=True) or {}
        try:
            name, description, price, stock, icon, is_active = _parse_shop_payload(data)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            conn.execute(
                """
                INSERT INTO shop_items (name, description, price, stock, icon, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (name, description, price, stock, icon, is_active, now_str()),
            )
        return jsonify({"ok": True})

    @app.route("/api/teacher/shop/items/<int:item_id>", methods=["PUT"])
    @require_teacher
    def api_teacher_update_shop_item(item_id: int) -> Any:
        data = request.get_json(silent=True) or {}
        try:
            name, description, price, stock, icon, is_active = _parse_shop_payload(data)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            existing = conn.execute("SELECT id FROM shop_items WHERE id = ?", (item_id,)).fetchone()
            if existing is None:
                return jsonify({"error": "상품을 찾을 수 없습니다."}), 404
            conn.execute(
                """
                UPDATE shop_items
                SET name = ?, description = ?, price = ?, stock = ?, icon = ?, is_active = ?
                WHERE id = ?
                """,
                (name, description, price, stock, icon, is_active, item_id),
            )
        return jsonify({"ok": True})

    @app.route("/api/teacher/shop/items/<int:item_id>", methods=["DELETE"])
    @require_teacher
    def api_teacher_delete_shop_item(item_id: int) -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            conn.execute("DELETE FROM shop_items WHERE id = ?", (item_id,))
        return jsonify({"ok": True})

    @app.route("/api/teacher/coupons/<int:coupon_id>/complete", methods=["POST"])
    @require_teacher
    def api_teacher_complete_coupon(coupon_id: int) -> Any:
        with get_connection(app.config["DB_PATH"]) as conn:
            coupon = conn.execute("SELECT * FROM student_coupons WHERE id = ?", (coupon_id,)).fetchone()
            if coupon is None:
                return jsonify({"error": "쿠폰을 찾을 수 없습니다."}), 404
            if coupon["status"] == "used":
                return jsonify({"error": "이미 사용 완료된 쿠폰입니다."}), 400

            conn.execute(
                "UPDATE student_coupons SET status = 'used', used_at = ? WHERE id = ?",
                (now_str(), coupon_id),
            )
        return jsonify({"ok": True})

    @app.route("/api/teacher/settings", methods=["PUT"])
    @require_teacher
    def api_teacher_update_settings() -> Any:
        data = request.get_json(silent=True) or {}
        currency_name = str(data.get("currency_name", "")).strip()
        class_title = str(data.get("class_title", "")).strip()
        new_pin = str(data.get("new_pin", "")).strip()
        student_updates = data.get("students")

        try:
            role_daily_reward = int(data.get("role_daily_reward", 10))
        except (TypeError, ValueError):
            return jsonify({"error": "1인 1역 기본 보상은 숫자여야 합니다."}), 400

        if not currency_name:
            return jsonify({"error": "화폐 단위 이름을 입력해주세요."}), 400
        if not class_title:
            return jsonify({"error": "학급 이름을 입력해주세요."}), 400
        if role_daily_reward <= 0:
            return jsonify({"error": "1인 1역 기본 보상은 1 이상이어야 합니다."}), 400
        if new_pin and (not new_pin.isdigit() or len(new_pin) != 4):
            return jsonify({"error": "교사 PIN은 숫자 4자리여야 합니다."}), 400

        with get_connection(app.config["DB_PATH"]) as conn:
            updates = {
                "currency_name": currency_name,
                "class_title": class_title,
                "role_daily_reward": str(role_daily_reward),
            }
            if new_pin:
                updates["teacher_pin"] = new_pin

            for key, value in updates.items():
                conn.execute(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    (key, value),
                )

            if isinstance(student_updates, list):
                for item in student_updates:
                    sid = int(item["id"])
                    sname = str(item.get("name", "")).strip()
                    savatar = str(item.get("avatar", "")).strip() or "🐣"
                    if not sname:
                        return jsonify({"error": "학생 이름은 비워둘 수 없습니다."}), 400
                    conn.execute(
                        "UPDATE students SET name = ?, avatar = ? WHERE id = ?",
                        (sname, savatar, sid),
                    )

        return jsonify({"ok": True})

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=False)
