"""SQLite database schema, seed data, and domain helpers for the Class Management App."""

from __future__ import annotations

import os
import random
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Iterator

DEFAULT_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "class_app.db")

DEFAULT_SETTINGS: dict[str, str] = {
    "currency_name": "코인",
    "teacher_pin": "1234",
    "class_title": "6학년 우리반 경제교실",
    "role_daily_reward": "10",
}

DEFAULT_STUDENTS: list[dict[str, str]] = [
    {"name": "김민준", "avatar": "🦁", "role_title": "칠판 지킴이", "role_desc": "쉬는 시간마다 칠판을 깨끗이 정리해요"},
    {"name": "이서윤", "avatar": "🐰", "role_title": "우유·간식 도우미", "role_desc": "우유와 간식 배분을 도와요"},
    {"name": "박도윤", "avatar": "🐯", "role_title": "에너지 지킴이", "role_desc": "빈 교실 불 끄기와 창문 환기를 확인해요"},
    {"name": "최하은", "avatar": "🦊", "role_title": "도서 부장", "role_desc": "학급 문고 책 정돈과 대여를 챙겨요"},
    {"name": "정우진", "avatar": "🐻", "role_title": "체육 도우미", "role_desc": "체육 시간 준비물과 공 정리를 맡아요"},
    {"name": "강지우", "avatar": "🐼", "role_title": "아침 방송·알림 도우미", "role_desc": "아침 전달 사항과 준비물을 안내해요"},
    {"name": "조현우", "avatar": "🐸", "role_title": "분리수거 대장", "role_desc": "교실 분리수거함 정리를 확인해요"},
    {"name": "윤서현", "avatar": "🐨", "role_title": "식물 돌보미", "role_desc": "교실 화분에 물 주기와 관찰을 해요"},
    {"name": "임지호", "avatar": "🐶", "role_title": "줄서기·이동 도우미", "role_desc": "특별실 이동 시 질서를 도와요"},
    {"name": "한예은", "avatar": "🐱", "role_title": "출석·과제 도우미", "role_desc": "아침 출석과 과제 제출 확인을 도와요"},
]

DEFAULT_SHOP_ITEMS: list[dict[str, Any]] = [
    {"name": "자리 바꾸기 우선권", "description": "다음 자리 배치 때 원하는 자리 1순위 선택!", "price": 80, "stock": 5, "icon": "🪑"},
    {"name": "숙제 1회 면제권", "description": "배움 공책 또는 간단한 과제 1회 면제", "price": 100, "stock": 3, "icon": "📝"},
    {"name": "급식 먼저 먹기 쿠폰", "description": "일주일 중 하루, 점심 급식 줄 1등 찬스", "price": 40, "stock": None, "icon": "🍱"},
    {"name": "원하는 노래 신청권", "description": "아침 자습이나 청소 시간에 우리 반 노래 선곡", "price": 30, "stock": None, "icon": "🎵"},
    {"name": "자유시간 10분 쿠폰", "description": "수업 마무리 후 보드게임·독서 자유시간 10분", "price": 50, "stock": 10, "icon": "⏰"},
    {"name": "선생님 칭찬 간식", "description": "달콤한 간식 1개와 교환할 수 있어요", "price": 25, "stock": 20, "icon": "🍬"},
]


def now_str() -> str:
    """Return local timestamp formatted as ISO string without microseconds."""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str() -> str:
    """Return local date formatted as YYYY-MM-DD."""
    return datetime.now().strftime("%Y-%m-%d")


def calculate_level_info(total_xp: int) -> dict[str, int]:
    """Compute level and progress metrics from cumulative XP.

    Level 1 starts at 0 XP.
    XP needed per level grows smoothly: Lv1->2: 100, Lv2->3: 150, Lv3->4: 200, ...
    """
    xp = max(0, int(total_xp))
    level = 1
    remaining = xp
    while True:
        needed = 100 + (level - 1) * 50
        if remaining < needed:
            progress_pct = int((remaining / needed) * 100) if needed > 0 else 0
            return {
                "level": level,
                "xp": xp,
                "current_level_xp": remaining,
                "next_level_xp": needed,
                "xp_to_next": needed - remaining,
                "progress_pct": progress_pct,
            }
        remaining -= needed
        level += 1


@contextmanager
def get_connection(db_path: str = DEFAULT_DB_PATH) -> Iterator[sqlite3.Connection]:
    """Open a SQLite connection, manage transaction commit/rollback, and always close."""
    conn = sqlite3.connect(db_path, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: str = DEFAULT_DB_PATH) -> None:
    """Create tables if missing and seed default classroom data on first run."""
    with get_connection(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS students (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                balance INTEGER NOT NULL DEFAULT 0,
                xp INTEGER NOT NULL DEFAULT 0,
                role_title TEXT NOT NULL DEFAULT '',
                role_desc TEXT NOT NULL DEFAULT '',
                avatar TEXT NOT NULL DEFAULT '🐣'
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                reward INTEGER NOT NULL DEFAULT 10,
                target_student_id INTEGER NULL REFERENCES students(id) ON DELETE CASCADE,
                task_date TEXT NOT NULL,
                is_daily INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS task_submissions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
                task_key TEXT NOT NULL,
                task_title TEXT NOT NULL,
                reward INTEGER NOT NULL,
                work_date TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                teacher_note TEXT NOT NULL DEFAULT '',
                requested_at TEXT NOT NULL,
                reviewed_at TEXT NULL,
                UNIQUE(student_id, task_key, work_date)
            );

            CREATE TABLE IF NOT EXISTS shop_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                price INTEGER NOT NULL,
                stock INTEGER NULL,
                icon TEXT NOT NULL DEFAULT '🎁',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS student_coupons (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
                shop_item_id INTEGER NULL REFERENCES shop_items(id) ON DELETE SET NULL,
                item_name TEXT NOT NULL,
                item_icon TEXT NOT NULL DEFAULT '🎁',
                price_paid INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'unused',
                purchased_at TEXT NOT NULL,
                used_at TEXT NULL
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
                tx_type TEXT NOT NULL,
                amount INTEGER NOT NULL,
                xp_delta INTEGER NOT NULL DEFAULT 0,
                reason TEXT NOT NULL,
                balance_after INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )

        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )

        student_count = conn.execute("SELECT COUNT(*) FROM students").fetchone()[0]
        if student_count == 0:
            for s in DEFAULT_STUDENTS:
                conn.execute(
                    """
                    INSERT INTO students (name, balance, xp, role_title, role_desc, avatar)
                    VALUES (?, 30, 30, ?, ?, ?)
                    """,
                    (s["name"], s["role_title"], s["role_desc"], s["avatar"]),
                )

            today = today_str()
            created = now_str()
            sample_tasks = [
                ("1일 1독서 기록하기", "아침 독서 후 배움 노트에 한 줄 요약 남기기", 15, None, today, 1),
                ("오늘 수업 준비물 챙기기", "수업 시작 전 책상 위 정돈 및 준비물 확인", 10, None, today, 0),
            ]
            for title, desc, reward, target_id, tdate, is_daily in sample_tasks:
                conn.execute(
                    """
                    INSERT INTO tasks (title, description, reward, target_student_id, task_date, is_daily, is_active, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (title, desc, reward, target_id, tdate, is_daily, created),
                )

            for item in DEFAULT_SHOP_ITEMS:
                conn.execute(
                    """
                    INSERT INTO shop_items (name, description, price, stock, icon, is_active, created_at)
                    VALUES (?, ?, ?, ?, ?, 1, ?)
                    """,
                    (item["name"], item["description"], item["price"], item["stock"], item["icon"], created),
                )


def get_settings(conn: sqlite3.Connection) -> dict[str, Any]:
    """Fetch classroom settings without exposing the teacher PIN."""
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    raw = {row["key"]: row["value"] for row in rows}
    return {
        "currency_name": raw.get("currency_name", DEFAULT_SETTINGS["currency_name"]),
        "class_title": raw.get("class_title", DEFAULT_SETTINGS["class_title"]),
        "role_daily_reward": int(raw.get("role_daily_reward", DEFAULT_SETTINGS["role_daily_reward"])),
    }


def verify_teacher_pin(conn: sqlite3.Connection, pin: str) -> bool:
    """Check whether the provided PIN matches the stored teacher PIN."""
    row = conn.execute("SELECT value FROM settings WHERE key = 'teacher_pin'").fetchone()
    expected = row["value"] if row else DEFAULT_SETTINGS["teacher_pin"]
    return str(pin).strip() == str(expected)


def serialize_student(row: sqlite3.Row) -> dict[str, Any]:
    """Attach computed level progress fields to a student row."""
    level_info = calculate_level_info(row["xp"])
    return {
        "id": row["id"],
        "name": row["name"],
        "balance": row["balance"],
        "xp": row["xp"],
        "role_title": row["role_title"],
        "role_desc": row["role_desc"],
        "avatar": row["avatar"],
        **level_info,
    }


def apply_currency_change(
    conn: sqlite3.Connection,
    student_id: int,
    amount: int,
    reason: str,
    tx_type: str,
) -> dict[str, Any]:
    """Apply currency give/deduct/reward/purchase to a student and log transaction.

    - Positive `give` or `task_reward`: grants matching XP (1:1).
    - Negative `deduct` or `purchase`: floors balance at 0 and NEVER reduces XP.
    """
    student = conn.execute("SELECT * FROM students WHERE id = ?", (student_id,)).fetchone()
    if student is None:
        raise ValueError("학생을 찾을 수 없습니다.")

    if amount == 0:
        raise ValueError("금액은 0이 될 수 없습니다.")

    old_balance = int(student["balance"])
    old_xp = int(student["xp"])

    if amount > 0:
        new_balance = old_balance + amount
        xp_delta = amount if tx_type in ("give", "task_reward") else 0
        actual_amount = amount
    else:
        deduct_req = abs(amount)
        if tx_type == "purchase" and old_balance < deduct_req:
            raise ValueError("보유 화폐가 부족합니다.")
        new_balance = max(0, old_balance - deduct_req)
        actual_amount = new_balance - old_balance
        xp_delta = 0

    new_xp = old_xp + xp_delta
    conn.execute(
        "UPDATE students SET balance = ?, xp = ? WHERE id = ?",
        (new_balance, new_xp, student_id),
    )
    conn.execute(
        """
        INSERT INTO transactions (student_id, tx_type, amount, xp_delta, reason, balance_after, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (student_id, tx_type, actual_amount, xp_delta, reason, new_balance, now_str()),
    )
    updated = conn.execute("SELECT * FROM students WHERE id = ?", (student_id,)).fetchone()
    return serialize_student(updated)


def get_student_today_tasks(conn: sqlite3.Connection, student_id: int, work_date: str | None = None) -> list[dict[str, Any]]:
    """Return today's role task + teacher-assigned missions for a student with submission status."""
    student = conn.execute("SELECT * FROM students WHERE id = ?", (student_id,)).fetchone()
    if student is None:
        raise ValueError("학생을 찾을 수 없습니다.")

    target_date = work_date or today_str()
    settings = get_settings(conn)
    role_reward = settings["role_daily_reward"]

    submissions_rows = conn.execute(
        """
        SELECT * FROM task_submissions
        WHERE student_id = ? AND work_date = ?
        """,
        (student_id, target_date),
    ).fetchall()
    sub_by_key = {row["task_key"]: dict(row) for row in submissions_rows}

    result: list[dict[str, Any]] = []

    if student["role_title"].strip():
        sub = sub_by_key.get("role")
        result.append(
            {
                "task_key": "role",
                "kind": "role",
                "title": f"[1인 1역] {student['role_title']}",
                "description": student["role_desc"] or "오늘 나의 학급 역할을 성실히 수행해요.",
                "reward": role_reward,
                "status": sub["status"] if sub else "todo",
                "teacher_note": sub["teacher_note"] if sub else "",
                "submission_id": sub["id"] if sub else None,
            }
        )

    task_rows = conn.execute(
        """
        SELECT * FROM tasks
        WHERE is_active = 1
          AND (is_daily = 1 OR task_date = ?)
          AND (target_student_id IS NULL OR target_student_id = ?)
        ORDER BY is_daily DESC, id DESC
        """,
        (target_date, student_id),
    ).fetchall()

    for task in task_rows:
        tkey = f"task:{task['id']}"
        sub = sub_by_key.get(tkey)
        result.append(
            {
                "task_key": tkey,
                "kind": "daily" if task["is_daily"] else "mission",
                "title": task["title"],
                "description": task["description"],
                "reward": task["reward"],
                "status": sub["status"] if sub else "todo",
                "teacher_note": sub["teacher_note"] if sub else "",
                "submission_id": sub["id"] if sub else None,
            }
        )

    return result


def build_random_role_assignments(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Suggest shuffled 1-person-1-role assignments across all students (preview only)."""
    students = conn.execute("SELECT id, name, avatar, role_title, role_desc FROM students ORDER BY id").fetchall()
    if len(students) < 2:
        return [dict(s) for s in students]

    role_pool = [
        {"role_title": s["role_title"], "role_desc": s["role_desc"]}
        for s in students
        if s["role_title"].strip()
    ]
    default_pool = [
        {"role_title": item["role_title"], "role_desc": item["role_desc"]}
        for item in DEFAULT_STUDENTS
    ]
    while len(role_pool) < len(students):
        role_pool.append(default_pool[len(role_pool) % len(default_pool)])

    shuffled = role_pool[: len(students)]
    random.shuffle(shuffled)

    # Rotate once if shuffle produced identical placement for everyone
    if all(shuffled[i]["role_title"] == students[i]["role_title"] for i in range(len(students))):
        shuffled = shuffled[1:] + shuffled[:1]

    return [
        {
            "student_id": students[i]["id"],
            "name": students[i]["name"],
            "avatar": students[i]["avatar"],
            "current_role_title": students[i]["role_title"],
            "role_title": shuffled[i]["role_title"],
            "role_desc": shuffled[i]["role_desc"],
        }
        for i in range(len(students))
    ]
