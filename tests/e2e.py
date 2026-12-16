"""Exercise the UI through real application routes. Run via the isolated runner."""
import io
import os
import zipfile
import pymupdf
from playwright.sync_api import expect, sync_playwright


def fixtures():
    pdf = pymupdf.open()
    pdf.new_page().insert_text((50, 70), "The orchard team picked 42 pears during the field study in September.")
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as doc:
        doc.writestr("word/document.xml", """<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>The orchard grew 99 apples for a separate experiment in May.</w:t></w:r></w:p></w:body></w:document>""")
    return [
        {"name": "Harvest.pdf", "mimeType": "application/pdf", "buffer": pdf.tobytes()},
        {"name": "Spring.docx", "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "buffer": stream.getvalue()},
        {"name": "Notes.md", "mimeType": "text/markdown", "buffer": b"# Orchard\n\nThe team measured the rainfall each month throughout the study."},
    ]


def exercise(page):
    page.goto("http://127.0.0.1:15917/", wait_until="networkidle", timeout=60000)
    page.get_by_text("No account yet", exact=False).click()
    page.get_by_label("Email").fill("reader@example.org")
    page.get_by_label("Password", exact=True).fill("temporary-password")
    page.get_by_role("button", name="Create account").click()
    question = page.get_by_placeholder("Ask a question", exact=False)
    expect(question).to_be_enabled(timeout=20000)
    print("Account and session created")
    upload = page.locator('input[type=file]')
    upload.set_input_files(fixtures())
    expect(page.get_by_text("ready", exact=True)).to_have_count(3, timeout=40000)
    print("PDF, DOCX and Markdown indexed")
    upload.set_input_files({"name": "Blank.md", "mimeType": "text/markdown", "buffer": b"   "})
    failed = page.locator("aside").get_by_role("button", name="Blank failed", exact=False)
    expect(failed).to_be_disabled(timeout=15000)
    expect(failed).to_contain_text("readable text")
    page.get_by_text("Harvest", exact=True).click()
    question.fill("How many pears were picked?")
    page.get_by_role("button", name="Send question").click()
    answer = page.get_by_text("The harvest yielded", exact=False)
    expect(answer).to_be_visible(timeout=25000)
    expect(page.get_by_role("button", name="Send question")).to_be_visible()
    for reload in (False, True):
        if reload:
            page.set_viewport_size({"width": 390, "height": 844})
            page.reload(wait_until="networkidle")
            expect(answer).to_be_visible(timeout=10000)
        page.locator("button.citation-chip").click()
        sheet = page.get_by_role("dialog")
        expect(sheet).to_contain_text("42 pears")
        expect(sheet).to_contain_text("Harvest")
        expect(sheet).to_contain_text("page 1")
        if reload:
            jump = page.get_by_role("button", name="Jump to document")
            expect(jump).to_be_in_viewport(ratio=0.99)
            jump.click()
        else:
            page.keyboard.press("Escape")
        expect(sheet).not_to_be_visible()
    expect(page.get_by_text("Harvest", exact=True)).to_be_in_viewport()
    print("Scoped chat and saved citation verified")
    page.set_viewport_size({"width": 1360, "height": 900})
    page.get_by_text("Harvest", exact=True).click()
    page.get_by_role("button", name="Delete Harvest").click()
    expect(page.get_by_text("Harvest", exact=True)).to_have_count(0)
    expect(page.get_by_text("Retrieval scoped", exact=False)).to_have_count(0)
    expect(page.locator("button.citation-chip")).to_have_count(0)
    expect(page.get_by_title("Source unavailable")).to_be_visible()
    page.get_by_title("Delete all uploaded documents").click()
    page.get_by_role("button", name="Yes, delete all").click()
    expect(page.get_by_text("No documents yet", exact=False)).to_be_visible(timeout=10000)
    question.fill("How many pears?")
    page.get_by_role("button", name="Send question").click()
    expect(page.get_by_text("Upload or select a document first", exact=False)).to_be_visible(timeout=15000)
    page.get_by_role("button", name="Sign out").click()
    expect(page.get_by_role("heading", name="Sign in")).to_be_visible()
    page.get_by_label("Email").fill("reader@example.org")
    page.get_by_label("Password", exact=True).fill("temporary-password")
    page.get_by_role("button", name="Sign in", exact=True).click()
    expect(answer).to_be_visible(timeout=15000)
    expect(page.get_by_title("Source unavailable")).to_be_visible()
    print("Deletion, empty search and sign-out verified")


if __name__ == "__main__":
    assert os.environ["NEXUS_E2E"] == "isolated"
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, channel=os.getenv("CHROME_CHANNEL"))
        page = browser.new_page(viewport={"width": 1360, "height": 900})
        errors = []
        page.on("requestfailed", lambda req: errors.append((req.url.split("?")[0][:90], req.failure)))
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("console", lambda msg: print(msg.type, msg.text[:230]) if msg.type in ["error","warning"] else None)
        page.set_default_timeout(10000)
        try:
            exercise(page)
            assert not errors, errors
            print("E2E passed")
        except Exception:
            print(errors, page.locator("body").inner_text()[:1300])
            raise
        finally:
            browser.close()
