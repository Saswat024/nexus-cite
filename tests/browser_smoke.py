"""Run against the local TanStack development server. No database or API keys needed."""
import base64
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def server_function(route):
    # TanStack dev builds encode the exported function name into the path.
    name = urlsplit(route.request.url).path.split("/")[-1]
    export = json.loads(base64.urlsafe_b64decode(name + "==="))["export"]
    if export.startswith("getSessions_"):
        route.fulfill(json={"result": [{"id": "a", "title": "First chat"}, {"id": "b", "title": "Second chat"}]})
    else:
        route.fulfill(json={"result": []})


def check(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/_serverFn/**", server_function)
    page.route("**/api/auth/signin", lambda r: r.fulfill(status=400, json={"error": "Invalid login credentials"}))
    requests = []
    page.route("**/api/chat", lambda route: requests.append(route))
    page.goto("http://127.0.0.1:5197/", wait_until="networkidle")
    expect(page.get_by_role("heading", name="Sign in")).to_be_visible()
    page.get_by_label("Email").fill("test@example.com")
    password = page.get_by_label("Password", exact=True)
    password.fill("dummy-password")
    page.get_by_role("button", name="Show password").click()
    expect(password).to_have_attribute("type", "text")
    page.get_by_role("button", name="Sign in").click()
    expect(page.locator("form [role=alert]")).to_contain_text("Wrong email")
    page.get_by_text("No account yet", exact=False).click()
    expect(page.locator("form [role=alert]")).to_have_count(0)
    expect(password).to_have_value("")
    expect(password).to_have_attribute("type", "password")
    expect(page.get_by_label("Email")).to_have_value("test@example.com")
    page.evaluate("""localStorage.setItem('atlas_auth_session',
        JSON.stringify({access_token: 'test', user: {id: 'test'}}))""")
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto("http://127.0.0.1:5197/workspace", wait_until="networkidle")
    question = page.get_by_placeholder("Ask a question", exact=False)
    expect(question).to_be_enabled()
    expect(page.get_by_text("Ask your documents", exact=True)).to_have_css("opacity", "1")
    page.get_by_title("Hide sidebar").click()
    expect(page.locator("aside")).not_to_be_in_viewport()
    page.get_by_title("Show sidebar").click()
    expect(page.locator("aside")).to_be_in_viewport(ratio=0.99)
    question.fill("First draft")
    page.get_by_text("Second chat", exact=True).click()
    expect(question).to_have_value("")
    question.fill("Which source?")
    with page.expect_request("**/api/chat"):
        page.get_by_role("button", name="Send question").click()
    expect(page.get_by_role("button", name="Stop", exact=True)).to_be_enabled()
    status = page.locator(".t-shimmer")
    expect(status).to_be_visible()
    animation = "el => getComputedStyle(el, '::before').animationName"
    assert status.evaluate(animation) == "t-shimmer"
    page.emulate_media(reduced_motion="reduce")
    assert status.evaluate(animation) == "none"
    expect(page.locator("[aria-label=Stop] [data-icon=b]")).to_have_css("transition-duration", "0s")
    requests[0].fulfill(
        content_type="text/event-stream", body='event: token\ndata: {"text":"partial"}\n\n'
    )
    expect(page.get_by_text("The answer was interrupted.", exact=False)).to_be_visible()
    expect(page.get_by_text("partial", exact=True)).to_have_count(0)
    page.get_by_text("First chat", exact=True).click()
    expect(question).to_have_value("First draft")
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, channel=os.getenv("CHROME_CHANNEL"))
        try:
            check(browser.new_page(viewport={"width": 375, "height": 812}))
            print("Mobile auth and desktop chat checks passed")
        finally:
            browser.close()
