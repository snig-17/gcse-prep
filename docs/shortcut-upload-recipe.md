# iPad Shortcut: GoodNotes PDF to R2 (UNTESTED, pending a real device)

Nothing here has been run on an iPad or against a deployed Worker. The server
side is covered by `app/test/upload.test.ts`; the Shortcut and Cloudflare Access
behaviour are unobserved. Record what actually happens in design doc 7.6.1.

## Recipe
1. Deploy the Worker. Set secrets: `wrangler secret put UPLOAD_SIGNING_KEY` and
   `wrangler secret put UPLOAD_TOKEN`. Both are required: `POST /api/upload-url`
   returns 503 if `UPLOAD_TOKEN` is unset.
2. Shortcuts app > New Shortcut > Details: enable "Show in Share Sheet", accept PDFs.
3. In GoodNotes: open the document > Share > Export as PDF > choose the Shortcut.
4. "Choose from Menu" (or "Ask for Input") for the subject, e.g. maths.
5. "Get Contents of URL": `https://<worker>/api/upload-url`, Method POST, Request
   Body JSON, field `subject` = chosen subject, header `Authorization: Bearer <UPLOAD_TOKEN>`
   (plus Access headers, see below).
6. "Get Dictionary Value" for `url` (and `key`).
6a. PDF only, max 22MB. Diagnosis sends the PDF to the model as one request (base64 adds a third,
   API limit 32MB), so larger files are refused at upload with 413. Photographed paper: add a
   "Make PDF" action on the iPad so N photos become ONE PDF capture; the server accepts no raw images.
7. "Get Contents of URL": the `url` value, Method PUT, Request Body = File,
   File = Shortcut Input (plus Access headers if the route is behind Access).
   A second PUT to the same URL is refused with 412 by design.
8. "Show Notification": Uploaded. Test with Access enabled; note status codes.

## Open Access decision
1. Everything behind Access, Shortcut sends a Service Token: create the token in
   Zero Trust, add a Service Auth policy, send `CF-Access-Client-Id` and
   `CF-Access-Client-Secret` on both calls. Secret lives in the Shortcut until rotated.
2. Exclude `/api/upload-url` and `/api/upload` from Access (Bypass), protected by the
   `UPLOAD_TOKEN` bearer (POST) and the signed URL (PUT). The bearer is then the
   sole gate on issuing URLs: make it long and random.
3. Shortcut path fails: Safari upload page behind normal Access login.

Unknowns: whether Get Contents of URL errors or follows an Access login redirect;
whether a Service Token works for PDF-sized PUT bodies.
