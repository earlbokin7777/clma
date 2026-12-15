"""End-to-end API tests covering all PRD requirements."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app


class ClassManagementAppTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp_dir.name, "test_class.db")
        self.app = create_app(db_path=self.db_path)
        self.client = self.app.test_client()

    def tearDown(self) -> None:
        self.tmp_dir.cleanup()

    def _login_teacher(self, pin: str = "1234") -> None:
        res = self.client.post("/api/teacher/verify-pin", json={"pin": pin})
        self.assertEqual(res.status_code, 200)

    def test_bootstrap_and_teacher_pin_protection(self) -> None:
        res = self.client.get("/api/bootstrap")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(len(data["students"]), 10)
        self.assertEqual(data["settings"]["currency_name"], "코인")
        self.assertFalse(data["teacher_authenticated"])

        # Teacher endpoints require PIN authentication
        unauth = self.client.get("/api/teacher/dashboard")
        self.assertEqual(unauth.status_code, 401)

        wrong_pin = self.client.post("/api/teacher/verify-pin", json={"pin": "9999"})
        self.assertEqual(wrong_pin.status_code, 403)

        self._login_teacher("1234")
        authed = self.client.get("/api/teacher/dashboard")
        self.assertEqual(authed.status_code, 200)

    def test_currency_give_deduct_xp_and_floor_zero(self) -> None:
        self._login_teacher()
        student_id = 1  # Initial balance=30, xp=30

        # Give 80 -> balance=110, xp=110 -> Level 2 (threshold 100)
        res_give = self.client.post(
            "/api/teacher/currency",
            json={"student_ids": [student_id], "mode": "give", "amount": 80, "reason": "발표 우수"},
        )
        self.assertEqual(res_give.status_code, 200)
        stu = res_give.get_json()["students"][0]
        self.assertEqual(stu["balance"], 110)
        self.assertEqual(stu["xp"], 110)
        self.assertEqual(stu["level"], 2)

        # Deduct 200 -> balance floors at 0, XP and level remain 110 / Lv.2
        res_deduct = self.client.post(
            "/api/teacher/currency",
            json={"student_ids": [student_id], "mode": "deduct", "amount": 200, "reason": "규칙 위반"},
        )
        self.assertEqual(res_deduct.status_code, 200)
        stu_after = res_deduct.get_json()["students"][0]
        self.assertEqual(stu_after["balance"], 0)
        self.assertEqual(stu_after["xp"], 110)
        self.assertEqual(stu_after["level"], 2)

    def test_tasks_and_role_assignment_flow(self) -> None:
        self._login_teacher()

        # Create a custom mission for student 2
        res_task = self.client.post(
            "/api/teacher/tasks",
            json={
                "title": "수학 문제집 1장 풀기",
                "description": "풀이 과정 포함",
                "reward": 25,
                "target_student_id": 2,
                "is_daily": False,
            },
        )
        self.assertEqual(res_task.status_code, 200)

        # Student 2 requests completion of 1인 1역 role task
        req1 = self.client.post("/api/students/2/tasks/request", json={"task_key": "role"})
        self.assertEqual(req1.status_code, 200)

        teacher_dash = self.client.get("/api/teacher/dashboard").get_json()
        self.assertEqual(len(teacher_dash["pending_submissions"]), 1)
        sub_id = teacher_dash["pending_submissions"][0]["id"]

        # Reject once, then re-request, then approve
        rej = self.client.post(
            f"/api/teacher/submissions/{sub_id}/review",
            json={"action": "reject", "note": "칠판 아래 분필 가루도 정리해 주세요"},
        )
        self.assertEqual(rej.status_code, 200)

        req2 = self.client.post("/api/students/2/tasks/request", json={"task_key": "role"})
        self.assertEqual(req2.status_code, 200)

        app_res = self.client.post(
            f"/api/teacher/submissions/{sub_id}/review",
            json={"action": "approve"},
        )
        self.assertEqual(app_res.status_code, 200)

        # Double-approve must fail
        double_app = self.client.post(
            f"/api/teacher/submissions/{sub_id}/review",
            json={"action": "approve"},
        )
        self.assertEqual(double_app.status_code, 400)

        # Student 2 balance increased by role_daily_reward (30 + 10 = 40) and XP = 40
        stu_dash = self.client.get("/api/students/2/dashboard").get_json()
        self.assertEqual(stu_dash["student"]["balance"], 40)
        self.assertEqual(stu_dash["student"]["xp"], 40)
        role_task = next(t for t in stu_dash["today_tasks"] if t["task_key"] == "role")
        self.assertEqual(role_task["status"], "approved")

        # Random role preview returns 10 suggestions without mutating DB until saved
        preview = self.client.get("/api/teacher/roles/random-preview").get_json()["preview"]
        self.assertEqual(len(preview), 10)

        save_roles = self.client.put(
            "/api/teacher/roles",
            json={
                "assignments": [
                    {"student_id": p["student_id"], "role_title": p["role_title"], "role_desc": p["role_desc"]}
                    for p in preview
                ]
            },
        )
        self.assertEqual(save_roles.status_code, 200)

    def test_shop_purchase_stock_and_coupon_usage(self) -> None:
        self._login_teacher()
        # Create limited stock item (stock=1, price=20)
        create_item = self.client.post(
            "/api/teacher/shop/items",
            json={
                "name": "특별 스티커",
                "description": "한정판",
                "price": 20,
                "stock": 1,
                "icon": "🌟",
                "is_active": True,
            },
        )
        self.assertEqual(create_item.status_code, 200)

        dash = self.client.get("/api/teacher/dashboard").get_json()
        item = next(i for i in dash["shop_items"] if i["name"] == "특별 스티커")

        # Student 3 buys it (initial balance=30, xp=30 -> balance=10, xp stays 30)
        buy_res = self.client.post("/api/students/3/shop/buy", json={"item_id": item["id"]})
        self.assertEqual(buy_res.status_code, 200)
        stu3 = buy_res.get_json()["student"]
        self.assertEqual(stu3["balance"], 10)
        self.assertEqual(stu3["xp"], 30)

        # Student 4 tries to buy sold-out item -> 400
        sold_out = self.client.post("/api/students/4/shop/buy", json={"item_id": item["id"]})
        self.assertEqual(sold_out.status_code, 400)

        # Student 3 requests coupon use, teacher completes it
        stu3_dash = self.client.get("/api/students/3/dashboard").get_json()
        coupon_id = stu3_dash["coupons"][0]["id"]

        use_req = self.client.post(f"/api/students/3/coupons/{coupon_id}/request-use")
        self.assertEqual(use_req.status_code, 200)

        complete = self.client.post(f"/api/teacher/coupons/{coupon_id}/complete")
        self.assertEqual(complete.status_code, 200)

        # Cannot complete twice
        complete_again = self.client.post(f"/api/teacher/coupons/{coupon_id}/complete")
        self.assertEqual(complete_again.status_code, 400)

    def test_settings_update_and_new_pin(self) -> None:
        self._login_teacher("1234")
        res = self.client.put(
            "/api/teacher/settings",
            json={
                "class_title": "6학년 2반 행복교실",
                "currency_name": "미소",
                "role_daily_reward": 15,
                "new_pin": "5678",
                "students": [{"id": 1, "name": "김민준(수정)", "avatar": "🦊"}],
            },
        )
        self.assertEqual(res.status_code, 200)

        self.client.post("/api/teacher/logout")
        self.assertEqual(self.client.post("/api/teacher/verify-pin", json={"pin": "1234"}).status_code, 403)
        self.assertEqual(self.client.post("/api/teacher/verify-pin", json={"pin": "5678"}).status_code, 200)

        boot = self.client.get("/api/bootstrap").get_json()
        self.assertEqual(boot["settings"]["currency_name"], "미소")
        self.assertEqual(boot["settings"]["class_title"], "6학년 2반 행복교실")
        self.assertEqual(boot["students"][0]["name"], "김민준(수정)")


if __name__ == "__main__":
    unittest.main()
