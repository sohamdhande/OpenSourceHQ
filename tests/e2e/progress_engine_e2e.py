import os
import sys
from playwright.sync_api import sync_playwright, expect

BASE_URL = os.environ.get("E2E_BASE_URL", "http://localhost:3010")


def login(page, email: str, password: str = "password123"):
    page.goto(f"{BASE_URL}/login", wait_until="networkidle")
    page.locator('input[type="email"], input[name="email"]').first.fill(email)
    page.locator('input[type="password"], input[name="password"]').first.fill(password)
    page.locator('button[type="submit"]').first.click()
    page.wait_for_url(lambda url: "/login" not in url, timeout=20000)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # 1. Mentee Flow: Dashboard -> Daily Log Evidence Picker -> Progress Hub -> Impact Dossier
        context = browser.new_context(viewport={"width": 1280, "height": 850})
        page = context.new_page()
        console_errors = []
        page.on("pageerror", lambda err: console_errors.append(str(err)))

        print("[E2E] 1. Logging in as mentee devon.mentee@nstsdc.org...")
        login(page, "devon.mentee@nstsdc.org")
        expect(page.get_by_role("button", name="Progress Hub")).to_be_visible(timeout=15000)
        expect(page.get_by_text("Weekly Wrap-Up Digest").first).to_be_visible(timeout=15000)

        # Trigger Weekly Digest preview in-app
        page.get_by_role("button", name="Send / Preview Digest").click()
        expect(
            page.get_by_text("saved local preview of your weekly digest", exact=False).first
        ).to_be_visible(timeout=15000)

        print("[E2E] 2. Navigating to Daily Log Evidence Picker...")
        page.goto(f"{BASE_URL}/org/nstsdc/student/daily-log", wait_until="networkidle")
        expect(page.get_by_text("Today's Evidence Picker", exact=False).first).to_be_visible(timeout=15000)

        print("[E2E] 3. Navigating to Student Progress Hub & testing all tabs...")
        page.goto(f"{BASE_URL}/org/nstsdc/student/progress", wait_until="networkidle")
        expect(page.get_by_text("Story of Progress Timeline").first).to_be_visible(timeout=15000)

        page.get_by_role("button", name="PR Journeys & Breakthroughs").click()
        expect(page.get_by_text("Contribution Mix (Anti-Vanity Breakdown)").first).to_be_visible(timeout=15000)
        expect(page.get_by_text("Open-Source Firsts & Breakthroughs").first).to_be_visible(timeout=15000)

        page.get_by_role("button", name="1:1 Check-In Brief").click()
        expect(page.get_by_text("Zero-Prep 1:1 Check-In Brief").first).to_be_visible(timeout=15000)
        expect(page.get_by_text("Shared 1:1 Co-Authored Agenda").first).to_be_visible(timeout=15000)

        page.get_by_role("button", name="Trajectory & Skill Map").click()
        expect(page.get_by_text("Skill Competency Map & Mentor Dimensions").first).to_be_visible(timeout=15000)

        print("[E2E] 4. Navigating to Student Impact Dossier & testing Markdown export endpoint...")
        page.goto(f"{BASE_URL}/org/nstsdc/student/dossier", wait_until="networkidle")
        expect(page.get_by_text("OpenSourceHQ Graduation Portfolio", exact=False).first).to_be_visible(timeout=15000)
        expect(page.get_by_role("button", name="Print / Save PDF")).to_be_visible()

        # Verify Markdown export returns 200 and omits private mentor notes
        md_resp = page.request.get(f"{BASE_URL}/api/progress/dossier?format=markdown")
        assert md_resp.status == 200, f"Expected 200 for dossier markdown, got {md_resp.status}"
        md_text = md_resp.text()
        assert "Verified Pull Requests" in md_text
        assert "Strictly internal calibration note" not in md_text

        context.close()

        # 2. Mentor Flow: Cohort Pulse Matrix -> Verify Split Pane -> Mentee 360 Tabs
        mentor_ctx = browser.new_context(viewport={"width": 1280, "height": 850})
        mpage = mentor_ctx.new_page()
        mpage.on("pageerror", lambda err: console_errors.append(str(err)))

        print("[E2E] 5. Logging in as mentor alex.mentor@nstsdc.org...")
        login(mpage, "alex.mentor@nstsdc.org")
        expect(mpage.get_by_role("button", name="Cohort Pulse Matrix")).to_be_visible(timeout=15000)

        print("[E2E] 6. Inspecting Cohort Pulse Matrix & Mentor SLA...")
        mpage.goto(f"{BASE_URL}/org/nstsdc/mentor/mentees", wait_until="networkidle")
        expect(mpage.get_by_text("Cohort Momentum Matrix", exact=False).first).to_be_visible(timeout=15000)
        expect(mpage.get_by_text("Pending Reports SLA").first).to_be_visible(timeout=15000)

        print("[E2E] 7. Verifying Mentor Report Review Verify Split Pane...")
        mpage.goto(f"{BASE_URL}/org/nstsdc/mentor/reports", wait_until="networkidle")
        review_btn = mpage.get_by_role("button", name="Review Submission").first
        review_btn.click()
        expect(mpage.get_by_text("Verify & Review Evidence", exact=False).first).to_be_visible(timeout=15000)

        print("[E2E] 8. Verifying Mentee 360 Profile Story Timeline, 1:1 Brief, and Analytics...")
        mpage.goto(f"{BASE_URL}/org/nstsdc/mentor/mentees", wait_until="networkidle")
        mpage.get_by_role("link", name="Devon Lane").first.click()
        mpage.wait_for_url("**/mentor/mentees/**", timeout=15000)
        expect(mpage.get_by_text("Story of Progress Timeline").first).to_be_visible(timeout=15000)
        mpage.get_by_role("button", name="1:1 Brief").click()
        expect(mpage.get_by_text("Zero-Prep 1:1 Check-In Brief").first).to_be_visible(timeout=15000)

        mpage.goto(f"{BASE_URL}/org/nstsdc/mentor/analytics", wait_until="networkidle")
        expect(mpage.get_by_text("Week-by-Week Cohort Trajectory").first).to_be_visible(timeout=15000)

        print("[E2E] 9. Verifying Mentor Self-Review Progress & Impact Dossier (/self)...")
        mpage.goto(f"{BASE_URL}/org/nstsdc/self/progress", wait_until="networkidle")
        expect(mpage.get_by_text("My Open-Source Progress").first).to_be_visible(timeout=15000)
        expect(mpage.get_by_text("Story of Progress Timeline").first).to_be_visible(timeout=15000)
        mpage.get_by_role("button", name="Trajectory & Skill Map").click()
        expect(mpage.get_by_text("Personal Open-Source").first).to_be_visible(timeout=15000)

        mpage.goto(f"{BASE_URL}/org/nstsdc/self/dossier", wait_until="networkidle")
        expect(mpage.get_by_text("OpenSourceHQ Mentor & Open-Source Dossier", exact=False).first).to_be_visible(timeout=15000)
        expect(mpage.get_by_text("Mentorship & Cohort Impact", exact=False).first).to_be_visible(timeout=15000)

        mentor_ctx.close()
        browser.close()

        if console_errors:
            print(f"[E2E] Uncaught page errors detected: {console_errors}", file=sys.stderr)
            sys.exit(1)

        print("[E2E] ALL E2E CHECKS PASSED!")


if __name__ == "__main__":
    main()
