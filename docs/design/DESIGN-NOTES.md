# Gradify design notes

How to read the Gradify mockups, which route each screen becomes, and the tokens, layout rules, theme, logo and icons to build them with. The product rules come from `docs/SPEC.md`. Final UI direction is **Style C · Navy & cream** (decided 2026-12-09); the older Style A and Style B boards are history and must not be used.

---

## 1. Source of truth

| Source | Link | Use it for |
| --- | --- | --- |
| Design canvas (Style C page) | https://claude.ai/artifact/DX7owKZQK4ftitftvGy9Mp#page-style-c | Every screen, desktop + mobile, light + dark. Pixel reference. |
| Interactive demo | https://claude.ai/artifact/2K3yTCKbzRWCW4s54BSuqA | Click-through of all 21 screens. Use the floating **All screens** menu, the light/dark switch and the **Desktop / Mobile** switch. |
| Design system board | Canvas board **C6 · Design system** (`StyleCDesignSystem.dc.html`) | Tokens, type scale, component samples, rules. |
| This file | `docs/design/DESIGN-NOTES.md` | Tokens as code, routes, layout rules. When this file and a mockup disagree on a *decision* (e.g. what a teacher may see), this file wins. When they disagree on a *pixel*, the mockup wins. |

### 1.1 How to read the mockups

- The canvas has one page, **"Style C · Navy & cream"**, with four rows:
  1. **Desktop light** (1440 px wide boards)
  2. **Desktop dark**
  3. **Mobile light** (390 px wide, inside a phone frame)
  4. **Mobile dark**
- Board files follow the pattern `StyleC<Screen>[Mobile][Dark].dc.html`. Example: `StyleCBuilderMobileDark.dc.html` is the exam builder, phone width, dark theme.
- Many boards contain **several states** behind a small segmented control at the top (for example *Errors* has 404 / Wrong code / Not open yet / Closed / Full / Offline; *Password* has Forgot / Sent / Reset / Done; *Import* has Upload / Processing / Review). Each state is a real UI state you must build.
- Every board has a sun/moon toggle. It exists only to preview the theme; in the app the theme toggle lives in the top bar (teacher) or navbar (public).
- Sample data in the mockups (Dr. A. Ndiaye, "Data Structures — Quiz 3", code `482 913`, 38 students) is placeholder data. Use it for the seed script, never hard-code it.
- Text in the mockups is the **intended copy**. Reuse it word for word unless SPEC.md says otherwise.
- "Back to demo" and "Demo: teacher starts the exam →" links are mockup-only. Do not build them.

### 1.2 Inspiration, not copies

Colours are inspired by exam.net, the builder layout by Wayground, the dashboard by TestInvite. Gradify must not copy their logos, wording, illustrations or exact layouts, and must not mention them in the product.

---

## 2. Screen inventory and routes

21 designed screens (some with several states). Routes use the Next.js App Router. Route groups in parentheses do not appear in the URL.

### 2.1 Public (no login)

| # | Screen (board) | Route | States to build | Notes |
| --- | --- | --- | --- | --- |
| 1 | Public homepage (`StyleCHome`) | `/` | — | Navbar: logo, How it works, Features, FAQ, student exam-code field, **Teacher sign up**, **Teacher sign in**, theme toggle. Hero, 3 steps, 6 features, student band, FAQ accordion, footer. |
| 2 | Student join, full screen (`StyleCJoin`) | `/join` and `/j/[code]` | Code entry → Name entry ("Exam found") → Waiting room (live only) | `/j/482913` pre-fills the code and jumps to the name step. Waiting room lives at `/exam/[code]/lobby`. Decided in step 2.6: the Wrong code, Not open yet, Closed and Full cards (row 7) replace the join card; a taken name is an error under the name field. While the code is looked up, screen readers hear "Looking for your exam…"; a rate-limited try shows the API's message plus "Try again in N seconds." (not in the mockups). A scheduled exam goes from the name step to `/exam/[code]`, with no waiting room. Built in step 3.1: the waiting room opens a student socket and shows the amber pill "38 students waiting" (`lobby:count`: connected students) once the first count arrives; before that it shows no count. When monitoring ≠ Off the exam footer's notice shows here too (§4.6, step 6.1). If the teacher ends or cancels the session while the student waits, the Closed card replaces the waiting room (step 3.8). |
| 3 | Teacher sign up (`StyleCSignUp`) | `/signup` | Default, field errors, password strength hint | Google button first, then email form. |
| 4 | Teacher sign in (`StyleCSignIn`) | `/signin` | Default, wrong credentials, locked out | "Keep me signed in on this device" = 30-day session; unchecked = browser session. |
| 5 | Forgot / reset password (`StyleCPassword`) | `/forgot-password`, `/reset-password#token=…` (token in the URL fragment) | Forgot → Check inbox → Set new password → Done | Reset link valid 30 minutes. Resend countdown. |
| 6 | Verify email (`StyleCVerify`) | `/verify-email` | Enter 6-digit code → Verified | Verified state offers **Create my first exam** and **Go to dashboard**. While the 60 s cooldown runs, "Resend code" is muted text "Resend code in 0:42"; after a resend, "We sent a new code." is announced. Pasting a code fills all six boxes. **Change it** signs out and opens sign up. Not in the mockup, decided in step 1.4. |
| 7 | 404 & error states (`StyleCErrors`) | `app/not-found.tsx` + inline states on `/join/*` and `/exam/*` | 404, Wrong code, Not open yet, Closed, Full (150), Offline/reconnecting | Offline is a banner inside the exam, below the header, not a page (step 3.7): Wi-Fi-off icon, “Connection lost, reconnecting…”, “Don’t worry, your answers are saved and your timer is kept on the server. Stay on this page.” and **Retry now**, after 3 s without a connection. |

### 2.2 Teacher app (login required)

All teacher routes sit in the `(teacher)` route group. They use the **App shell** (§4.2), in the nested group `(shell)`, except four full-width screens in `(focus)`: the exam builder (#11), preview, live classroom (#15) and results (#16). Those have their own header with a back link and no sidebar or bottom tab bar.

| # | Screen (board) | Route | Sidebar item | Notes |
| --- | --- | --- | --- | --- |
| 8 | Dashboard (`StyleCDashboard`) | `/dashboard` | Overview | Greeting + date, Import / New exam buttons, 4 stat cards (3 since step 3.8: "Attempts this month" is hidden with the plans, SPEC.md, Free-plan limits), LIVE NOW banner (only if a session is running), exams table with tabs All / Drafts / Scheduled / Live / Closed. Greeting from the browser clock: "Good morning" (5–11), "afternoon" (12–17), "evening", then a title and the surname when the name starts with one ("Dr. Ndiaye"), else the first name. With no exams (decided in step 1.7) every tab shows the empty state "No exams yet" / "Create your first exam, or import one from a PDF or Word file." / **New exam**; Import PDF / Word and New exam open `/exams/new`. Decided in step 2.3: an empty tab reads "No exams here"; a draft's mode is "Not set" and its attempts "—"; a row opens the builder; trends that are zero are left out; **Average score** covers the last 30 days against the 30 before and reads "—" without attempts. Decided in step 3.4: one LIVE NOW banner per live session (lobby, running, paused or an open window), newest first, between the stat cards and the exams table, and none when nothing is live. Each reads "LIVE NOW" with the pulsing green dot (still with reduced motion), the exam title, "Join code 482 913 · 38 joined · 12 submitted" and **Open live view**; the whole banner links to `/sessions/:id/live`. The timer (screen readers hear "Time left") counts down to `endsAt` while running, stays frozen at what was left with an amber "Paused" badge while paused, and is hidden in the lobby and for an open window. Banners and stat cards refresh when a session starts or ends (`sessions:changed`, SOCKET-EVENTS.md); the joined and submitted counts refresh on those events only, not live (left for later). |
| 9 | My exams (`StyleCExams`) | `/exams` | Exams | Card grid, same tabs, a "Search exams or courses" field, "Sort: Last edited" (a label: there is one order). Card CTA changes by status, in the mockup's words: draft **Continue editing** (builder), scheduled **Publish again** (`/publish`; the mockup says "Edit schedule", but a session can't be edited and publishing makes a new one, decided in step 3.8), live **Open live view**, closed **View results**. Decided in step 2.3: a closed exam whose session was cleaned up shows **Continue editing**; the card's "⋯" menu holds **Duplicate** (copies at once, with a toast) and **Delete**, which asks "Delete this exam?" and shows there why an exam in use can't go; a search without results reads "No exams match your search". |
| 10 | Create exam (`StyleCNewExam`) | `/exams/new` | Exams | Step 1: Start from scratch / Import PDF or Word / Duplicate an exam. Step 2: title, course, time limit, instructions. Decided in step 2.3: Start from scratch is preselected; Duplicate shows an "Exam to duplicate" list that fills step 2 from the chosen exam (title with "(copy)"), ready to edit, and is off while there are no exams; the time limit is a number of minutes (1–480) with "minutes" in the field; **Create exam** opens the builder. Decided in step 4.1: Import is on; with it picked the button reads **Continue to upload →**, which creates the exam from step 2 and opens its Upload step (`/exams/[examId]/import`). |
| 11 | Exam builder (`StyleCBuilder`) | `/exams/[examId]/edit` | Exams | Breadcrumb, "Draft · saved", **Settings / Preview / Publish** in the top bar. Stats bar "5 questions · 7 points · 15 minutes". One card per question. Right column: Publish checklist + Delivery. Decided in step 2.4: the correct answer is ticked on the card; **Edit** opens the form in the card (text, points, explanation, options or accepted answers and match rules), one card at a time, and a new question opens it; **+ Add question** is a menu of the three types. Reorder with the handle under the number (mouse, touch, keyboard) or **Move up / Move down** in the form. **Delete** asks first. The number uses `--muted-foreground`, since the mockup's colour is too faint to read. The checklist always shows the mockup's rows and adds a row for each other problem; "Imported questions reviewed" only shows with imported questions. Without questions: "No questions yet". When a save fails: "Draft · not saved" with **Try again**. **Settings** opens an "Exam details" dialog with the fields of Create exam. **Import** (step 4.5) is a link to the exam's Upload step; it saves the draft first, like the other links out of the builder. Delivery is saved with the draft; late joining starts on (ARCHITECTURE.md, not the mockup), and auto-submit is locked on, "Always on". |
| 12 | Import PDF / Word + review (`StyleCImport`) | `/exams/[examId]/import` and `/exams/[examId]/import/[jobId]` | Exams | Steps: Upload → Processing → Review. Review is side-by-side: original page left, drafts right. Decided in step 4.1 (Upload; states the mockup doesn't show): the whole dashed box is a drop zone, and while a file is dragged over it the title reads "Drop to upload". While the file uploads: "Uploading {fileName}…" with a 6 px progress bar and the percent beside it; then "Checking the file…" with a spinner while the API checks it. When it is accepted the job page opens. A wrong type, an empty file or one over 20 MB (in the browser or after the API's checks): "Upload a PDF or Word (.docx) file up to 20 MB.", with **Choose file** to pick another. A failed PUT or lost connection: "Upload failed. Check your connection and try again." with **Try again** (same file) and **Choose file**. A reached limit shows the `LIMIT_REACHED` message. Decided in step 4.4 (Processing, and what the mockup doesn't show): the Processing card is as in the mockup: the file tile (name; meta line "4 pages · 2.8 MB · scanned", the page count and "scanned" left out until the worker knows them, the size 1024-based: KB under 1 MB, else MB with one decimal), the percent beside it, the 8 px bar, the step rows and "This usually takes under a minute. You can leave this page." "File uploaded" is always done. The "Reading scanned pages (OCR)" row shows only for a scanned file or while the stage is `ocr`. While the file is being read (stage `reading`) the first row after "File uploaded" is current; while queued the bar is at 0 % and only "File uploaded" is done. Accessible names: the bar is "Import progress", the rows list "Import progress steps" (each row says done, in progress or not started), and a polite status reads out the current row. A failed import (not in the mockup): the file tile, then a danger alert with the `ERROR_MESSAGES` text for the job's error code (`IMPORT_FAILED`: "We couldn’t read this file. Try exporting it again as PDF."; `IMPORT_FILE_INVALID`: "Upload a PDF or Word (.docx) file up to 20 MB."), **Retry** (primary) only while the job can still be retried, and **Upload another file** (secondary next to Retry, primary without it), which opens the Upload step. Retry puts the job back on the Processing step at 0 %; if it is refused the alert shows "This import can’t be retried. Upload the file again." (`IMPORT_NOT_RETRYABLE`) and only **Upload another file** is left. Decided in step 4.5 (Review; the copy of the cards and footer is the mockup's, the rest is not in the mockup): the stepper's "Review questions" is current. **Banner**, warning style while a draft is flagged, else success: "We found 14 questions. 2 need your attention before you can add them."; for one, "We found 1 question. 1 needs your attention before you can add it."; with nothing to check, "We found N questions.". **Layout:** from 1024 px the viewer (5fr, sticky at the top) beside the drafts (7fr); below 1024 px one column, the viewer first. **Viewer:** "Original · page 1 of 4" with **Previous page** / **Next page** (44 px icon buttons), then the page picture (alt "Page 1 of the original file", from a signed URL fetched when the page is shown) with a box over each question found on it, named "Question 3" for screen readers and pressed while selected: `--sky` border and tint when selected, `--amber` border when it has a flag with a pill or something to fix (such as a missing answer), clear otherwise (sky on hover). A box selects its card, focuses it and scrolls it into view; using a card turns the viewer to its page. While the picture loads: a skeleton with "Loading the page…"; a scanned page over the monthly OCR limit: "Not read: monthly scan limit reached"; a picture that won't load (after one new URL): "Couldn’t load this page" with **Try again**. A Word file has no pages: the viewer is "Original text", the text the selected question was read from ("Select a question to see the text it was read from." without one). **Cards** (region "Questions found", each an article "Question 3"): "03 · Multiple choice" (in capitals) on the left; on the right one warning pill per flag, with its icon, in a list named "Things to check": "Check OCR text" (`ocr`), "Low confidence" (`low_confidence`), "Check question type" (`ambiguous_type`), "Possible duplicate" (`duplicate`), "Repeated options" (`duplicate_options`), "Text too long" (`too_long`); nothing when there is no flag. No confidence percentage is shown, and `no_answer` has no pill: the builder's warning under the question ("Choose the correct answer.", "Add at least one accepted answer.") says it and goes once the answer is set (changed after step 4.5, at the teacher's request). The body is the builder's question card (`QuestionCardBody`, compact: smaller text, options in two columns from 640 px): the correct answer is ticked on the card and saved at once; **Edit** / **Done** opens the builder's form in the card, and typing saves after a 600 ms pause. A pending card with a flag pill, or one with something to fix, has a 2 px `--amber` border; the selected card a `--sky` ring. The builder's warnings show under the question, with the issues the API sends back with `IMPORT_DRAFT_INVALID`. A failed save: "Not saved. {message}" with **Try again**. Buttons **Edit**, **Remove**, **Approve** (names "Edit question 3", "Remove question 3", "Approve question 3"); an approved draft shows a success pill "Approved" instead of **Approve**, and editing it makes it pending again. Every draft starts pending: nothing reaches the exam unreviewed. **Remove** asks first: "Remove this question?" / "Question 3 won’t be added to your exam. You can’t undo this." / **Remove question** (danger); then screen readers hear "Question 3 removed." and the focus goes to the top of the list. **Footer:** "**12 of 14** questions approved" ("question" for one), **Approve all remaining** (off when none is left) and **Add 12 questions to exam** ("Add 1 question to exam"; off until one is approved). Sticky at the bottom from 768 px; below that it ends the list, above the tab bar. Approve all approves every pending draft that is ready and screen readers hear "Approved 12 questions. 2 need fixing first." ("1 needs fixing first."; just "Approved 12 questions." when none does). Add saves any edit still waiting, adds the approved drafts to the exam in one go and opens the builder; an error (such as `LIMIT_REACHED`) shows under the buttons. **Failed with drafts:** the failed card above adds "We found 3 questions before this stopped." and **Review what was found** (primary; **Retry** and **Upload another file** become secondary). It opens the review with the warning banner "This import stopped early. These are the questions found before it stopped." and **Retry** in it while the job can still be retried. **Done:** "These questions were added to your exam." with **Open the builder**. Drafts loading: a skeleton with "Loading the questions…" for screen readers; if they can't be loaded: "Couldn’t load the questions" with **Try again**; none left: "No questions to review" / "Upload another file, or add questions in the builder." with **Upload another file**. While the job loads: a skeleton with "Loading the import…" for screen readers; if it can't be loaded: "Couldn’t load this import" with the error and **Try again**. |
| 13 | Exam settings + publish (`StyleCExamSettings`) | `/exams/[examId]/publish` | Exams | Mode, timing, fairness & monitoring, access, Review and publish card. Success state shows code, link, QR. Decided in step 2.5: it starts from the builder's Delivery settings or the last publish. **Opens** and **Closes** are the browser's date and time fields, empty at first, in the teacher's time zone. The time limit is typed in minutes and counts for this session only. Under the monitoring control, one line describes each level (not in the mockup): Off "Nothing is recorded.", Standard "Records tab changes and extra devices, and blocks copy and paste.", Strict "Standard, plus full screen and one device at a time." Strict monitoring adds a small field, **Auto-submit after this many violations** (empty = never). Auto-submit and the full name are locked with "Always on". Late joining stays in the builder. The review card has the rows of the Publish checklist, with the schedule in the last one; **Publish exam** is off while the exam has problems. When the exam already has an upcoming or live session, a note shows its time and code and says that publishing again creates a separate session. After publishing, the settings are locked and the success card takes the focus. |
| — | Preview as student | `/exams/[examId]/preview` | Exams | Reuses the student exam screen (#19) with a "Preview" ribbon; nothing is saved. Not a separate board. Decided in step 2.5: the amber ribbon at the top says "This is what students see. Nothing is saved." with **Back to questions**. The teacher can answer, flag and move around; **Review and submit** only says that it is a preview. Questions and options are in the teacher's order, and the timer shows the full time limit without running. Without questions it is an empty state. |
| 14 | Live & scheduled sessions (`StyleCSessions`) | `/sessions` | Sessions | Tabs: Live now / Upcoming / Past. LIVE NOW banner. Table: Exam, Type, When, Code, Students, Actions. Decided in step 3.4: **Tabs** (screen-reader name "Show sessions"): Live now = lobby, running, paused or an open window; Upcoming = scheduled; Past = ended. Counts on Live now and Upcoming ("Live now (1)", "Upcoming (0)"), not on Past. The tab is kept in `?tab=live|upcoming|past`; without it the page opens on Live now when something is live, else Upcoming. Sessions move between tabs without a reload (`sessions:changed` and a timer at the next window boundary). **Banners** (list "Live sessions", on the Live now tab): one per live session, newest first: "LIVE NOW", the exam title, "Code 482 913 · 38 joined · 12 submitted", then "· started 14:00" when running or paused, or "· open until 18:00" for an open window; an amber "Paused" badge while paused; **Open live view →**. **Table** (region "Sessions table"): Type badge Live (green) or Scheduled (blue). When: "Not started yet" (lobby); "Today, started 14:00" (running or paused); "Open until 18:00" (open window); "Fri 12 Dec, 09:00 to 11:00" (upcoming; when it closes on another day, the full date on both ends); Past: "2 Dec, 14:00" (live), "28 Nov, 09:00 to 18:00" (scheduled; the mockup's "all day" is dropped), "2 Dec, not started". Code "482 913" until the session ends, then "—" (the code is released). Students: "N joined" (Live now), "Up to N" (Upcoming), "N submitted" (Past). **Actions:** Live now and Upcoming rows: **Copy link** (copies `APP_URL/j/<code>`; reads "Copied" for 2 s and screen readers hear "Link copied"; failure toast "We couldn’t copy the link. Try again.") and **Open live view** (Upcoming rows too, instead of the mockup's "Edit schedule": a session can't be edited, and publishing again creates a separate session). Past rows: **Run again** and **View results** (the results page is a later step). Run again on a live session makes a new lobby with a new code (toast "New session ready. Code 777 888.") and opens its live view; on a scheduled session it opens the exam's publish page to pick a new window. **States:** Live now empty: "Nothing live right now" / "Publish an exam as a live session and it shows up here." / **New exam**; Upcoming empty: "No upcoming sessions" / "Schedule an exam and it shows up here." / **New exam**; Past empty: "No past sessions yet" / "Sessions show up here once they end." (no button). Loading: skeleton rows (screen readers hear "Loading your sessions…"). Load error: "We couldn’t load your sessions." / **Try again**. **Phones:** the table keeps its columns (min 760 px) and scrolls inside its card with the first column sticky (§4.3); no card rows. Past shows the latest 50 ended sessions, no paging (left for later). |
| 15 | Live classroom (`StyleCLive`) | `/sessions/[sessionId]/live` | Sessions | Lobby state (code + QR big, joined count, **Start exam**) and Running state (time left, submitted count, roster rows, **End exam now** in red). Has a projector-friendly layout. Lobby state built in step 3.1, Running, Paused and Ended in step 3.2, the row menu (other-device resume), submit times and the late-join ribbon in step 3.3 (§4.7). |
| 16 | Results & analytics (`StyleCResults`) | `/sessions/[sessionId]/results` | Analytics | Tabs Overview / Questions / Students. Export PDF / Export Excel. Decided in step 5.1 (Overview tab; not in the mockup): while the session hasn't ended the header shows a **Live** badge, the subtitle drops "closed …" ("Live classroom · version 1") and the numbers follow the roster without a reload; before anyone submits, the stat values read "—" and the Overview shows "No submissions yet" / "The results appear here as students submit."; another teacher's session or an unknown id shows "We couldn’t find that." / "This session doesn’t exist, or it belongs to another teacher."; each distribution bar is a button labelled "{n} students scored {a–b} percent", and a screen-reader table carries the same numbers under the headers "Score (%)" / "Number of students"; below 640 px the bin labels show each bin's start only (0, 10 … 90). The tabs nav is labelled "Results sections". Decided in step 5.2 (not in the mockup): the **Questions** tab adds two columns to the mockup's: Question / Type / Correct / Discrimination / Avg time / Most common wrong answer, hardest first (lowest % correct, then position); a negative discrimination reads "−0.09", a typed blank answer is quoted (`"n/2"`), a missing value is "—", and while any discrimination is "—" the line "Discrimination shows once 10 students have submitted." sits under the table; before anyone submits it shows the Overview's "No submissions yet" state. The **Students** tab is Rank / Student / Score / Time / Submitted / Proctoring, by rank (ties share it); Submitted reads "By student", "Auto at time limit", "Ended by teacher", "Window closed" or "Auto at event limit", and for a student who hasn't submitted "In progress", "Not started" or "Voided" with "—" for rank, score and time; Proctoring is a pill "No flags" (neutral) or "1 flag" / "N flags" (warning; the mockup says "events", changed in step 6.2), counting the student's flags, `flagCount` (§4.8; other events, such as a blocked paste, are only in the details pop-up); errors read "We couldn’t load the students", and with nobody joined "No students yet" / "Students appear here as they join." The Overview ends with **Across sessions** / "Average and median score of each session of this exam": a table (screen-reader name "Sessions of this exam") with Session / Version / Submitted / Average / Median, the current row marked "This session", hidden when the exam has one session. All three tables keep their columns on phones and scroll sideways inside their card (4.3). Decided in step 5.4: the header holds **Student submissions**, then **Export PDF** (bordered) and **Export Excel** (the primary accent pill, per tpl-Results). Export Excel downloads `<exam title>-<YYYY-MM-DD>-results.xlsx` with times in the browser's time zone; while it runs the button is disabled with a spinner and `aria-busy`, and a refused export shows a toast (429: "Too many requests. Wait a moment and try again."). Decided in step 5.5: **Export PDF** works the same way (spinner, `aria-busy`, the same 429 toast) and downloads `<exam title>-<YYYY-MM-DD>-results.pdf`, the results report: A4 portrait in the Style C light colours (white page, navy text, sky accents and chart bars, bordered cards and tables), set in Plus Jakarta Sans 500/700/800, with a typed text that Plus Jakarta Sans can't draw (Greek, Cyrillic, IPA letters such as ɔ) set in Noto Sans 500/700 (the font files are bundled with the API under the SIL OFL 1.1; scripts neither font has print blank, docs/ARCHITECTURE.md, Exports), with the logo tile and `APP_NAME` wordmark, the five stats, the score distribution, the Questions table and the Students table (no monitoring column), and "Page x of y" in the footer (docs/ARCHITECTURE.md, Exports). No exam paper or answer key PDF in v1. |
| 17 | Student submissions (`StyleCSubmission`) | `/sessions/[sessionId]/submissions` (pop-up via `?student=<participantId>`) | Analytics | Full-width list. Filters: All students (n) / Flagged (n) / No flags. Row = avatar, name, score, monitoring badge, "View details ›". Details only in a **pop-up card**. Built in step 5.3 (§4.8): Results links to it with a secondary **Student submissions** button in its header. |
| — | Analytics index | `/analytics` | Analytics | List of closed and running sessions linking to #16. Reuse the Sessions table styling (no separate board). Decided in step 5.3: page title "Analytics"; it reads `GET /api/sessions` and lists every session that isn't `scheduled` (lobby, running, paused, open window, ended): the Live now group first, newest first, then the Past group, latest ended first. It uses `SessionsTable` with `variant="analytics"` (region "Sessions table"): the Actions column holds only **View results** (`/sessions/:id/results`), no **Copy link** or **Run again**. Rows follow `sessions:changed` like `/sessions`. Empty (not in a mockup): "No sessions to analyse yet" / "Sessions appear here once they start."; loading and load error reuse the Sessions copy ("Loading your sessions…", "We couldn’t load your sessions." / **Try again**). |
| 18 | Account, plan & usage (`StyleCAccount`) | `/settings` (`?tab=profile|plan|notifications`) | Settings | Tabs: Profile and sign-in / Plan and usage / Notifications. Appearance: Light / Dark / System. Danger zone: Delete account. Decided in step 1.7 (not in the mockup): **Change photo** waits for uploads (phase 4); email is read-only; Google row "Not connected" + **Connect**, and **Disconnect** only for accounts with a password; accounts without a password read "No password yet. You sign in with Google." with **Set a password** (emails the reset link); **Change password** opens a dialog (Current password, New password with the strength hint); a fourth row "Sign out of all devices" / "Signs you out everywhere, including this browser." with **Sign out everywhere** and a confirm dialog; **Delete account** opens "Delete your account?" asking "Type your email to confirm" (plus Password when the account has one), the red button stays off until the email matches, then the teacher lands on `/` with "Your account was deleted.". Appearance is a radio group. Notifications (step 6.4): **Results are ready** ("Email me when a scheduled exam closes") and **Import finished** ("Email me when a PDF or Word import is ready to review") can both be switched. Each saves at once; quick changes save one after another. If a save fails, that switch goes back and the tab shows "We couldn’t save your email choice. Try again.". On phones the switch stays on the right of its text. Only while `SHOW_PLANS` is on: a read-only **Usage limits** row, with the note "Usage emails are coming soon." above the list. Since step 3.8 the **Plan and usage** tab and the **Usage limits** notification are hidden (`SHOW_PLANS`, SPEC.md, Free-plan limits); `?tab=plan` opens the first tab. |

### 2.3 Student exam (no account)

| # | Screen (board) | Route | Notes |
| --- | --- | --- | --- |
| 19 | Student exam (`StyleCExam`) | `/exam/[code]` | Header: logo, exam title, **Saved** indicator, mute toggle, timer pill. Question card "QUESTION n OF N · TYPE", flag toggle, lettered answer options, Previous / Next (last = **Review and submit**, which opens the submit dialog), question navigator grid, monitoring notice in footer. Before a scheduled exam starts: the Start screen (no mockup; copy in 4.6). No session in the tab: "Join the exam again" card. Built in step 2.8. |
| 20 | Submitted / time's up (`StyleCSubmitted`) | `/exam/[code]/done` | States: Submitting… / Time's up (auto-submitted) / Your exam was submitted (Strict, too many violations; no mockup, §4.6) / Submitted with score "12 / 15" and %. **Score only**, never answers. |
| 21 | Design system (`StyleCDesignSystem`) | — (dev only: `/dev/design-system` behind `NODE_ENV !== 'production'`) | Optional living style guide page for checking tokens and components. |

### 2.4 Navigation map

```
/ ──► /signup ──► /verify-email ──► /dashboard
  ├─► /signin ──────────────────────► /dashboard
  │      └─► /forgot-password ─► (email) ─► /reset-password ─► /signin
  └─► /join (or navbar code field, or /j/[code])
         └─► name ─► /exam/[code]/lobby (live) ─► /exam/[code] ─► /exam/[code]/done
                 └─► /exam/[code] (scheduled, starts immediately after instructions)

/dashboard ─► /exams ─► /exams/new ─► /exams/[id]/edit ◄─► /exams/[id]/import[/jobId]
                                         └─► /exams/[id]/publish ─► (published: code/link/QR)
/sessions ─► /sessions/[id]/live ─► /sessions/[id]/results ─► /sessions/[id]/submissions?student=…
/settings
```

---

## 3. Design tokens

Every colour is a CSS variable. Components use **semantic tokens only** (e.g. `bg-primary`, `text-muted-foreground`), never raw hex. This keeps a later brand-colour change to one file (`apps/web/src/styles/tokens.css`).

### 3.1 Core palette (from C6 · Design system)

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--background` | `#FBF8F3` (cream) | `#161C27` | Page ground |
| `--card` | `#FFFFFF` | `#1F2735` | Cards, tables, dialogs |
| `--surface` | `#F4EFE6` | `#263042` | Table header rows, subtle panels, segmented-control track |
| `--band` | `#F4EFE6` | `#1B2230` | Full-width homepage band behind the three steps |
| `--border` | `#E8E1D4` | `#313C50` | 1 px warm borders |
| `--input` | `#FFFFFF` | `#1B2230` | Text input background |
| `--input-border` | `#D9D0C0` | `#3A465B` | Text inputs (1.5 px) |
| `--outline` | `#A39A8A` | `#56627A` | Outlined button on the homepage (1.5 px) |
| `--foreground` | `#253041` | `#EAEEF4` | Main text |
| `--foreground-sub` | `#4A5568` | `#B3BDCC` | Secondary text, body copy |
| `--muted-foreground` | `#667085` | `#93A0B4` | Labels, hints, meta |
| `--primary` | `#2C3648` (navy) | `#0B7AB0` | Primary buttons, sidebar (light) |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` | Text on primary |
| `--sky` | `#1EA7E1` | `#1EA7E1` | Selection, toggles "on", chart bars, active tab underline. Text links use `--sky-text` |
| `--sky-strong` | `#1592CC` | `#1EA7E1` | Selected answer border + letter badge |
| `--sky-soft` | `#E6F6FC` | `#173447` | Selected answer background, soft buttons, active nav (light) |
| `--sky-soft-border` | `#BEE7F7` | `#23506B` | Soft button border |
| `--sky-text` | `#0B6E99` | `#7DD3F5` | Text on sky-soft, join code digits |
| `--amber` | `#F2A541` | `#F2A541` | Progress, highlights, homepage curve band |
| `--amber-soft` | `#FDF1DE` | `#3A2C15` | "Closed" pill, amber chips |
| `--amber-text` | `#8A5A12` | `#F8C77A` | Text on amber-soft |
| `--success` | `#059669` | `#10B981` | Correct answer tick, "Submitted" |
| `--success-soft` | `#E7F8F1` / `#ECFDF5` | `#11302A` | Live pill, correct option bg |
| `--success-text` | `#047857` | `#6EE7B7` | Text on success-soft |
| `--success-border` | `#A7F3D0` | `#1F6B52` | Builder: border of the correct option and of accepted answers |
| `--warning` | `#EA580C` | `#FB923C` | Builder issues, monitoring flags, last-minute timer |
| `--warning-soft` | `#FFF4EA` | `#3A2212` | Warning pills ("0:48 left", "⚑ 2 flags") |
| `--warning-text` | `#9A3412` | `#FDBA74` | Text on warning-soft |
| `--warning-border` | `#FDBA74` | `#7A3B12` | Question card with a problem |
| `--danger` | `#DC2626` | `#F87171` | **End exam now**, delete account |
| `--danger-solid` | `#DC2626` | `#DC2626` | Danger button background. White text on the dark `--danger` is only 2.8:1 |
| `--danger-solid-hover` | `#B91C1C` | `#B91C1C` | Danger button on hover: darker, because `--danger-solid` at 90 % gives white text only 4.3:1 |
| `--danger-soft` | `#FDECEC` | `#3A1D1D` | Wrong-code error icon bg |
| `--danger-text` | `#B42318` | `#FCA5A5` | Error text |
| `--info-soft` | `#EAF2FF` | `#1C2A44` | "Scheduled" pill, "Not open yet" |
| `--info-text` | `#1D4ED8` | `#9CC2FF` | Text on info-soft |
| `--neutral-soft` | `#F1EBE0` | `#2B3547` | "Draft" pill, "No flags" chip |
| `--track` | `#EFE8DC` | `#313C50` | Progress bar track, toggle "off" |
| `--segment-active` | `#FFFFFF` | `#3A465B` | Selected item in a segmented control |
| `--option-ground` | `#FFFDF9` | `#222B3A` | Builder: background of an answer option |
| `--ring` | `#1592CC` | `#1EA7E1` | Focus ring. `--sky` on cream is only 2.6:1; a focus ring needs 3:1 |
| `--navbar` | `#2C3648` | `#111722` | Public navbar, join screen stage |
| `--navbar-foreground` | `#E6EBF2` | `#E6EBF2` | Teacher sign in link |
| `--navbar-sub` | `#C9D1DD` | `#C9D1DD` | Navbar links, text on the auth panel and stage |
| `--navbar-muted` | `#A3AEBF` | `#A3AEBF` | Public footer text |
| `--navbar-border` | `#4A566B` | `#4A566B` | Theme button on navy |
| `--navbar-outline` | `#8C99AD` | `#8C99AD` | Teacher sign up button |
| `--accent-on-navy` | `#7DD3F5` | `#7DD3F5` | Avatar initials in the sidebar, ticks on the auth panel |
| `--draft-dot` | `#A39A8A` | `#7F8BA0` | Dot in the "Draft" pill |
| `--scheduled-dot` | `#3B82F6` | `#60A5FA` | Dot in the "Scheduled" pill |
| `--live-dot` | `#10B981` | `#10B981` | Dot in the "Live" pill |
| `--closed-dot` | `#F2A541` | `#F2A541` | Dot in the "Closed" pill |

### 3.2 Sidebar tokens (teacher app shell)

| Token | Light | Dark |
| --- | --- | --- |
| `--sidebar` | `#2C3648` | `#1B2230` |
| `--sidebar-foreground` | `#F3F5F8` | `#EAEEF4` |
| `--sidebar-muted` | `#A3AEBF` | `#93A0B4` |
| `--sidebar-active` | `#3B485D` | `#26364D` |
| `--sidebar-active-foreground` | `#FFFFFF` | `#CDEEFF` |
| `--sidebar-card` | `#354155` | `#1F2735` (plan meter card) |
| `--sidebar-border` | `#3E4A5E` | `#313C50` |
| `--sidebar-sub` | `#C9D1DD` | `#B3BDCC` (links that are not active) |
| `--sidebar-track` | `#4A566B` | `#2B3547` (plan meter track) |

Public navbar background: `#2C3648` light, `#111722` dark.

### 3.3 Status pills

Status always pairs colour with a label (and a dot or icon). Never colour alone.

| Status | Light bg / text / dot | Dark bg / text / dot |
| --- | --- | --- |
| Draft | `#F1EBE0` / `#4A5568` / `#A39A8A` | `#2B3547` / `#B3BDCC` / `#7F8BA0` |
| Scheduled | `#EAF2FF` / `#1D4ED8` / `#3B82F6` | `#1C2A44` / `#9CC2FF` / `#60A5FA` |
| Live | `#E7F8F1` / `#047857` / `#10B981` | `#11302A` / `#6EE7B7` / `#10B981` |
| Closed | `#FDF1DE` / `#8A5A12` / `#F2A541` | `#3A2C15` / `#F8C77A` / `#F2A541` |

Pill shape: `padding 3px 10px`, `border-radius 9999px`, `12px / 600`, 6 px dot with 7 px gap.

### 3.4 Tailwind wiring

Use shadcn/ui's CSS-variable approach. Store colours as hex in `tokens.css` and map them in `tailwind.config.ts`. The app uses Tailwind 4, which loads that file through `@config` in `globals.css`. Our colours **replace** Tailwind's palette, so `bg-red-500` and the like don't exist. A test compares `tokens.css` with the tables in 3.1 and 3.2: change both together. Light values also apply to `.light` and dark ones to `.dark` on any element, so one page can show both themes.

```css
/* apps/web/src/styles/tokens.css (excerpt) */
:root {
  --background: #FBF8F3; --card: #FFFFFF; --surface: #F4EFE6; --border: #E8E1D4;
  --foreground: #253041; --foreground-sub: #4A5568; --muted-foreground: #667085;
  --primary: #2C3648; --primary-foreground: #FFFFFF;
  --sky: #1EA7E1; --sky-soft: #E6F6FC; --sky-text: #0B6E99; --amber: #F2A541;
  --success: #059669; --warning: #EA580C; --danger: #DC2626;
  --radius-card: 16px; --radius-option: 14px; --radius-input: 12px;
}
.dark {
  --background: #161C27; --card: #1F2735; --surface: #263042; --border: #313C50;
  --foreground: #EAEEF4; --foreground-sub: #B3BDCC; --muted-foreground: #93A0B4;
  --primary: #0B7AB0; --sky-soft: #173447; --sky-text: #7DD3F5;
  --success: #10B981; --warning: #FB923C; --danger: #F87171;
}
```

```ts
// tailwind.config.ts (excerpt)
colors: {
  background: 'var(--background)', card: 'var(--card)', surface: 'var(--surface)',
  border: 'var(--border)', foreground: 'var(--foreground)',
  primary: { DEFAULT: 'var(--primary)', foreground: 'var(--primary-foreground)' },
  sky: { DEFAULT: 'var(--sky)', soft: 'var(--sky-soft)', text: 'var(--sky-text)' },
  amber: { DEFAULT: 'var(--amber)', soft: 'var(--amber-soft)', text: 'var(--amber-text)' },
  // …one entry per token in §3.1
},
borderRadius: { card: 'var(--radius-card)', option: 'var(--radius-option)', input: 'var(--radius-input)' },
fontFamily: { sans: ['var(--font-jakarta)', 'Inter', 'system-ui', 'sans-serif'] },
```

shadcn/ui's default `--primary` etc. expect HSL triplets. Either convert these hex values to HSL triplets, or edit the generated components to use `var(--x)` directly. Pick one and keep it consistent (recommended: hex + `var()`; simpler to compare against mockups).

---

## 4. Layout rules

### 4.1 Global rules (from the design system board)

1. **Never** put pure `#000` or `#FFF` page backgrounds side by side. Page ground is cream (light) or `#161C27` (dark). White is for cards only.
2. **Navy** = primary buttons + sidebar. **Sky blue** = selection, links, focus, "on" toggles. **Amber** = progress and highlights. Do not swap these roles.
3. **Radius:** pill buttons (`9999px`), 16 px cards, 14 px answer options, 12 px inputs, 10 px builder options, 8–9 px segmented-control items, 20 px large panels.
4. **Borders:** 1 px warm borders (`--border`). Shadows only on pop-overs, dialogs, dropdowns and the selected segmented item (`0 1px 2px rgba(0,0,0,.08)`).
5. **Spacing:** 4 px grid. Cards pad 20–24 px. Page padding 32 px desktop, 16 px mobile.
6. **Touch targets:** student answer options at least **62 px** tall; any tappable control at least 44 × 44 px on mobile.
   **Widths:** mobile-first; every page works with no sideways scrolling at 360, 390, 768, 1024 and 1440 px. Text never overflows its container.
7. **Status = colour + label/icon**, never colour alone (accessibility).
8. **Theme** follows the device setting by default, with a sun/moon override saved per browser (teachers can also set Light / Dark / System in Settings → Appearance).
9. **Max content widths:** teacher main area 1100 px; public sections 1240 px of content, plus the page padding (`max-w-public`); student exam column 820 px; join and result cards 420–640 px.

### 4.2 Teacher app shell (desktop ≥ 1024 px)

```
┌──────────────┬────────────────────────────────────────────────────┐
│ Sidebar      │ Top area: breadcrumb / page title + page actions    │
│ 220–256 px   │────────────────────────────────────────────────────│
│ navy         │ Main content (max 1100 px, padding 32 px)           │
│              │                                                     │
│ Logo         │                                                     │
│ WORKSPACE    │                                                     │
│  Overview    │                                                     │
│  Exams       │                                                     │
│  Sessions    │                                                     │
│  Analytics   │                                                     │
│  Settings    │                                                     │
│              │                                                     │
│ Free plan    │                                                     │
│ meter card   │                                                     │
│ Avatar+name  │                                                     │
└──────────────┴────────────────────────────────────────────────────┘
```

- The builder, preview, live classroom and results don't use the shell (§2.2).
- Sidebar: `padding 22px 14px`, items 2 px apart, active item uses `--sidebar-active` background. The plan meter card shows "Free plan · 41% · 412 of 1,000 attempts this month" (the highest-used limit). Hidden since step 3.8, while the app is completely free: see SPEC.md, Free-plan limits.
- Page header: page title 32/700 on the dashboard, 28/700 on the other pages, 24/700 on phones (`letter-spacing -0.03em`), theme switch, primary action on the right (**New exam** navy pill, **Import PDF / Word** secondary pill).
- Tables: header row on `--surface` with `--foreground-sub` text, rows separated by 1 px `--border`, 13–14 px text, row hover `--surface`. Whole row clickable where it opens something.

### 4.3 Teacher app on tablet and phone

- **768–1023 px:** sidebar collapses to an icon rail (64 px) with tooltips.
- **< 768 px (designed at 390 px):** no sidebar. Slim **top bar** (logo, theme switch, avatar) + **bottom tab bar** with 5 items: **Home, Exams, Sessions, Analytics, Settings** (Lucide: `House`, `FileText`, `Radio`, `BarChart3`, `Settings`). The active tab is `--sky-text`: `--sky` on white is only 2.7:1. Bottom bar respects `env(safe-area-inset-bottom)`.
- Cards stack in one column. Stat cards become a 2 × 2 grid.
- Wide tables keep their columns and **scroll sideways** inside their card (`overflow-x: auto`), with the first column sticky.
- Live classroom roster on phone keeps only **name, status, monitoring flag**.

### 4.4 Public pages

- **Navbar:** navy (`#2C3648`, dark `#111722`), height ~64 px. Left: logo. Centre: How it works, Features, FAQ (anchor links). Right: compact "Student exam code" input with arrow button, **Teacher sign up** (white outline/soft), **Teacher sign in**, theme toggle. When something doesn't fit, it moves into a **menu** (decided 2026-12-12; this replaces the mockup's phone navbar, which had no menu):

  | Width | Bar | Menu panel |
  | --- | --- | --- |
  | < 768 px | logo, theme toggle, menu button | How it works, Features, FAQ, Teacher sign up, Teacher sign in |
  | 768–1023 px | logo, code field, Teacher sign in, theme toggle, menu button | sections + Teacher sign up |
  | 1024–1180 px | + Teacher sign up | sections |
  | ≥ 1181 px | everything, no menu button | — |

  The menu button (44 × 44, Lucide `Menu` / `X`, "Open menu" / "Close menu") is a disclosure with `aria-expanded`. The panel drops below the bar on navy, with items at least 44 px tall. It closes on Esc (focus returns to the button), on a link click and on a route change. Below 768 px the code field moves into the hero.
- **Hero:**
  - Wavy navy header shape that dips deeper on the right, with an **amber curved band** under it. Draw it as one SVG behind header + hero (no straight strips). The curve must sweep smoothly across the full width (not flat then curved). Keep the navy band shallow.
  - Headline in **two sizes, weight 500, normal letter spacing (no extra tracking)**: line 1 "Online exams," at **34 px** (mobile 23 px); line 2 "made simple for teachers" at **52 px** (mobile 32 px). The HTML export still has an older one-size headline; these sizes win.
  - Sub-copy 16–17 px, then **Create a free teacher account** (navy pill) and **I'm a student, join an exam** (secondary pill), on phones the exam-code card, then the hint "Students never need an account. They join with a code."
  - Hero card on the right: **small (~420 px)** simple dashboard glimpse: "My exams", "+ New exam", three rows (Biology quiz · Live, Chemistry test · Scheduled, Algebra practice · Draft) with skeleton lines. Its pill colours are decorative and follow the mockup, not §3.3. It sits fully on the cream ground and must not touch the navy or amber shapes. **No floating stat numbers.**
- Sections below: "From question paper to results in three steps" (3 numbered cards), "Everything you need to run fair exams" (6 feature cards with Lucide icons, `minmax(300px,1fr)` grid), student band "Students just need the code" with **Try the student view**, FAQ accordion (4 items, +/− sign), footer on every public page (Privacy, Terms, Contact, © 2026 Gradify). Contact opens an email to `CONTACT_EMAIL` in `apps/web/src/config.ts`.

### 4.5 Auth pages (sign up, sign in, password, verify)

- Desktop: split screen. Left = navy panel with logo, a short tagline ("Assessments made simple for teachers.", "Good to see you again.", "Locked out? It happens.", "One last step."), three ✓ benefit lines and "Are you a student? Join an exam with your code →". Right = form card on cream with "← Back to home".
- Mobile: drop the navy panel; logo above the form.
- Inputs: 46 px tall, 12 px radius, 1.5 px `--input-border`, label 13/600 above, error text 13 px `--danger-text` below. Focus = 2 px `--ring`.
- Google button first, then an "or" divider, then email form.
- New-password placeholder: "At least 10 characters". The mockups say 8, but the minimum is 10 (SECURITY.md).
- Password strength hint (sign-up, `zxcvbn-ts`, loaded on the first keystroke): four 4 px bars and one 12 px line. Score 0–1: one `--danger` bar, "Weak. Try a longer password or a few unrelated words."; 2: two `--success` bars, "Good. Add a symbol to make it stronger." (or "Good. A few more characters make it stronger." when it has a symbol); 3: three bars, "Strong."; 4: four bars, "Very strong.". The API still enforces the rules.
- The terms checkbox starts **unticked** (the mockup shows it ticked): consent has to be given. Its error is "Accept the terms to continue.".
- Wrong credentials, locked out, rate limited and network errors show in a `--danger-soft` alert above the fields, which takes focus. Locked out adds **Reset your password**. A taken email shows under the email field with **Sign in instead**.
- The Google button is a link (`/api/auth/google/start`) styled as the mockup's button: it leaves the app for Google. On sign-in it carries `next` and the "Keep me signed in" choice.
- A failed Google sign-in returns to `/signin?error=google`, which shows "We couldn’t sign you in with Google. Try again or use your email and password." in the same alert (not in the mockups).
- Teacher shell: the avatar in the phone top bar and the avatar/name block at the bottom of the sidebar open an account menu with the name, the email and **Sign out**. If signing out fails, the teacher stays signed in and a toast says "We couldn’t sign you out. Check your connection and try again." (not in the mockups).

### 4.6 Student screens

- **Join:** full-screen centred card (max 640 px) on navy stage (light) / `#111722` (dark). Code field shows digits large and spaced ("482 913"). Steps: code → "EXAM FOUND" card with title, teacher, question count, minutes → full name → **Join exam** → waiting room ("You're in, Aminata", "Waiting for your teacher to start the exam.", "38 students waiting").
- **Exam:**
  - Header bar on `--card`: logo, exam title, **Saved** status, theme toggle, mute toggle, timer pill. Save status: "Saved" (check icon) / "Saving…" (spinner, still under reduced motion) / "Offline · answers saved on this device" (wifi-off icon, warning text; phones show only "Offline" and screen readers still hear the long text). It is a polite live region. Offline shows whenever the connection is lost, even with nothing waiting.
  - Connection banner (`ConnectionBanner`, step 3.7): in the page flow below the header and progress bar, max 820 px, `bg-info-soft text-info-text`, copy as in 2.1 row 7. **Retry now** is a secondary button, 44 px high, full width on phones. While the server restarts it is a quiet “Reconnecting…” (spinner, `bg-surface` with a border; not in the mockups) for at most 90 s, and the header doesn't say Offline. While the exam is paused the banner sits above the overlay, without the “Don’t worry…” line.
  - Timer pill: dot + time in tabular figures, `role="timer"` with the label "Time left". It shows the time alone, like the mockup (`0:48`), without a "left" suffix. It turns **warning** (`bg-warning-soft text-warning-text border-warning-border`, `bg-warning` dot) in the last minute.
  - Question card max 820 px: label 12/700 caps "QUESTION 3 OF 15 · MULTIPLE CHOICE", question 28/700 (mobile 20–22), options as lettered cards (A–D badges 30 px, 8 px radius). Selected option: 1.5 px `--sky-strong` border, `--sky-soft` bg, filled letter badge.
  - True/False: two option cards. Fill-in-the-blank: one large text input (min 56 px tall) with "Your answer" label.
  - Footer: **Previous** (secondary) / **Next** (primary; last question = **Review and submit**). These labels are kept over the mockup's "Next question" / "Submit exam": submitting always goes through the review dialog. Navigator grid of numbered squares: answered = sky-soft, flagged = amber dot, current = filled primary square (as drawn in the mockup). Keys: **N** next, **P** previous, **F** flag, ignored while typing in the answer box.
  - Flag toggle: "Flag for review" / "Flagged" (`aria-pressed`).
  - Submit dialog ("Review and submit"): title "Submit your exam?", "N of M answered", then "N unanswered" and "N flagged", each with "Question N" buttons that jump to that question (or "You have answered every question."), then "You can’t change your answers after you submit." Buttons **Keep working** (secondary) / **Submit exam** (primary). Submit exam, or the timer reaching zero, locks the page with an info ribbon "Submitting your answers…" while the waiting answers are sent and the exam is submitted, then opens `/exam/[code]/done`. With no connection the ribbon stays until the answers and the submit get through. If the timer reached zero on a device that was offline and the server then says the exam is paused or time is left, the ribbon goes and the exam goes on (step 3.8). If the server refuses the submit, the ribbon turns red with the error and **Try again**.
  - Mute toggle next to the timer: Lucide `Volume2` / `VolumeX`, 44 px on phones, `aria-pressed`, label "Mute sound" / "Unmute sound". Remembered on the device.
  - Other states use the join card (`MessageCard` on the stage): "Join the exam again" / "Your exam link has expired. Join again with the code." / **Join again** (to `/j/<code>`); "This tab is closed" / "You continued on another device. This tab is closed." (when the student continues on another device); "We couldn’t load your exam" / **Try again** when the API can't be reached (after 4 automatic retries); "Loading your exam…" while loading.
- **Start screen** (scheduled exams, before the attempt exists; no mockup, step 2.8): join-style card with the exam title (h1), "Time limit: 15 min · closes at 14:30" ("closes on Friday 12 December at 14:30" on another day), an "Instructions" label over the teacher's instructions (line breaks kept), "Monitored exam · tab changes are recorded" in an info box when monitoring ≠ Off, the note "The timer starts when you press Start exam." and the **Start exam** button (52 px). The click also unlocks the one-minute chime. When the exam closes while the student is still here (the closing time, or the teacher ends it early), the card is replaced by "This exam is closed"; a student who continued on another device sees "This tab is closed" (step 3.5).
  - Monitoring notice when proctoring ≠ Off: "Monitored exam · tab changes are recorded". The same line for Standard and Strict, on the Start screen, in the live waiting room (an info box with `ShieldAlert`, step 6.1) and in the exam footer. No screen tells the student the auto-submit limit or a count (decided in step 6.1).
- **Monitoring in the exam** (step 6.1, not in the mockups; `STUDENT_EXAM.monitoring` in `features/exam/messages.ts`):
  - **Full-screen overlay** (Strict): the same modal as "Paused by your teacher" (`BlockingOverlay`, §4.7), with the `Maximize` icon in the amber circle and one large primary button, full width on phones, with a spinner until the browser answers. First entry (a live exam, or after a refresh): "This exam runs in full screen" / **Go full screen**. After leaving: "Return to full screen to continue" / "Your timer is still running." / **Return to full screen**. It takes the focus and gives it back, the exam behind is inert, and it can't be closed another way. The pause overlay replaces it; the connection banner sits above it.
  - **No full screen** (an iPhone, or the browser refused): a notice in `bg-info-soft text-info-text` with `Info`, above the question (`role="status"`), for the whole exam: "This browser can’t show the exam in full screen. You can continue without it."
  - **Blocked copy, cut or paste:** one toast, however often they try: "Copy and paste are turned off in this exam." The right-click menu just doesn't open.
- **Result:** card with "Submitted. Well done, Aminata!", exam + teacher line, "YOUR SCORE 12 / 15 · 80%", "Your teacher will share the answers and feedback. You can close this tab now." Time's-up variant: "Time's up. Your answers were submitted automatically when the timer reached zero."
  - Built in step 2.9 (`features/done/DoneScreen.tsx`): the score is big with "/ 15" smaller and the percent on its own line, as drawn; screen readers hear "12 / 15 · 80%". The Time’s up variant (amber clock) has the heading "Time’s up", the line above and the score, without the greeting or the exam + teacher line. In a tab that doesn't know the joined name the greeting is "Submitted. Well done!". "Submitting your answers…" / "Please keep this tab open for a moment." shows while the score loads. If answers were refused after time ran out, the amber line "Some answers were not saved because the connection was lost after time ran out." sits above the score. Submitted by Strict monitoring (step 6.1, not in the mockups): a neutral variant with an `Info` icon in the info colours, "Your exam was submitted" / "It was submitted automatically because you left the exam too many times." and the score as usual, without the greeting or the exam + teacher line. No session in the tab: the "Join the exam again" card; the API can't be reached: "We couldn’t load your exam" / **Try again**.

### 4.7 Live classroom (projector view)

- **Lobby:** big join instructions "Go to gradify.app/join and enter **482 913**" with the code in the join-code style (48–120 px / 800, `--sky-text`), QR code, "No account needed. Just type your name.", big joined count, **Start exam** navy pill.
  - Built in step 3.1 (`features/live/`): the header has the exam title and "15 questions · 15 min · Live classroom"; **Start exam** shows only for a live session in `lobby`, with **Cancel session** beside it (below); it is wired in step 3.2 (with nobody connected it shows an alert and the lobby stays: "No students have joined yet.", or, when students joined and all have gone, "No students are connected right now. Ask them to reopen the exam page, then try again.", step 3.8). The join panel (address from `APP_URL`, code, joined count, QR code "QR code to join") shows while students can still join (lobby, and scheduled sessions not yet closed). "38 students joined" counts every student who joined, disconnected ones too. Below it, the "Joined so far" roster with the Running columns. With nobody yet, the roster card says "No students have joined yet." The roster shows the first 11 rows, then "Showing 11 of 38 students · **Show all**" (and **Show fewer** once open, not in the mockups). On phones (< 768 px) it keeps Student, Status and Monitoring and hides #, Joined and Progress.
  - Status pills: Waiting (neutral), Answering (sky), Submitted (success) and **Disconnected** (warning, Wi-Fi-off icon; not in the mockups: no socket for 10 s, decided in step 3.1). A lost connection shows the shared connection banner above the panel, with **Retry now** and without the students' “Don’t worry…” line; a server restart shows the quiet “Reconnecting…” (step 3.7), and so does a live view that is connected but couldn't get its current state yet: the last one stays on screen while it asks again (step 3.8).
  - **Cancel session** (step 3.8, not in the mockups): a secondary button before **Start exam**, for a live session that won't be used. It opens the shared confirm dialog (danger): title "Cancel this session?", description "Students in the waiting room will see that this exam is closed. This can’t be undone.", confirm **Cancel session** (red), Cancel. The session then shows the Ended state below, and the waiting room shows the "This exam is closed" card (§2.1 row 7).
- **Running:** stat row (Time left 6:42 · 21 of 38 submitted · "17 still working · 1 flagged"), roster as **horizontal table rows** (not tiles): `# · Student (avatar + name) · Joined · Status pill · Progress bar + "6/15" · Monitoring`. "Showing 11 of 38 students · Show all". **End exam now** button in `--danger`.
  - Built in step 3.2 (`features/live/LiveRunning.tsx`). Once the exam has started the roster is titled "Students", as drawn, and the join panel goes. "Still working" counts students with an attempt in progress, connected or not (Answering + Disconnected), so it is approximate; "flagged" counts the students with a flag. The mockup says "1 left the tab", but another device and a lost window or full screen are flags too (step 6.2). The copy below is not in the mockups and was proposed in step 3.2:
  - **Pause / Resume:** an outline (secondary) **Pause** button next to **End exam now**. While paused it reads **Resume**, the Time left card shows an amber "Paused" chip, and the clock stays frozen.
  - **End dialog** (the shared confirm dialog, danger): title "End the exam now?", description "Everyone still working is submitted with the answers they’ve saved. This can’t be undone.", confirm **End exam now** (red), Cancel. The red button stays busy (spinner) until the server answers, which can take a while with a large class. An error shows inside the dialog and keeps it open, or opens it again if the teacher closed it meanwhile. The Cancel session dialog works the same way.
  - **Ended:** the stat row and the buttons go; a card with a success check says "Exam ended" with a **See results** link (results page: a later step). The roster stays, every row Submitted; when nobody joined it says "No students joined this session."
  - **Scheduled exams** (step 3.5, not in the mockups): the same view without Start, Pause or the stat row; the join panel stays while students can join. The header line ends with the window instead of "Live classroom": "3 questions · 15 min · Opens Sun 13 Dec, 09:00" (upcoming), "… · Open until 18:00" (open), "… · Scheduled exam" (ended); a time today shows without its date. The page opens and ends by itself at those times. **End exam now**, with the End dialog above, shows only while the window is open.
  - The header line under the title wraps instead of being cut off, so the times stay readable on phones (step 3.5).
  - Decided in step 3.3 (not in the mockups):
  - **Submitted time:** once a student submits, their Joined cell reads "Submitted 14:32" instead of the join time.
  - **Row menu:** each row of a student who hasn't submitted ends with a 44 px "⋯" icon button ("Actions for {name}" for screen readers; the column header is the screen-reader-only "Actions"). Its one item, **Let them continue on another device**, needs no confirm and shows the toast "{name} can continue on another device until 14:42." (an error shows as an error toast). No menu once the session has ended. Phones keep Student, Status and Monitoring plus the menu button.
  - **Student, joined late (live only):** when the student's time is more than 5 s shorter than the time limit, an amber ribbon (hourglass icon, `role="status"`) above the exam header says "You joined late, so you have less time. The exam ends at the same time for everyone."
  - **Student, replaced:** after the move, the old device shows the "This tab is closed" card (§4.6) in the waiting room as well as in the exam. In Strict monitoring an older tab or device shows it too, as soon as the exam is opened in a newer one (step 6.1).
  - **Student, paused:** a modal over the exam that can't be closed: amber pause icon, "Paused by your teacher" / "Your timer is stopped. The exam continues when your teacher resumes it." The exam behind is inert and its inputs disabled; the timer pill stays frozen. It goes away on resume. When the teacher ends the exam the student goes to the normal "Submitted…" done screen (§4.6).
  - **Monitoring column** (step 6.2), the first that applies:
    - a flag: a warning pill with the Flag icon and the latest flag: "Left the tab", "Left the window", "Exited full screen" or "Another device" (the last not in the mockups). A blocked copy, paste or menu never shows here;
    - no flags, but a browser without full screen (Strict): "No full screen" in a neutral pill without an icon. It is not a flag;
    - otherwise muted "None".
  - **Note** (step 6.2, not in the mockups): "Flags are signals, not proof." under the roster, once the exam has started or the scheduled window is open, and after the end, when there are rows.
  - **Phones** (step 6.2): the longer monitoring labels wrap inside their pill. Once the exam has started or the window is open the avatars are hidden, to leave room for the names, and Disconnected shows without its icon.
- Must stay readable at 1280 × 720 on a projector: minimum 14 px body, code ≥ 48 px.

### 4.8 Student submissions (teacher)

- Full-width list. Columns: **Student** (avatar + name), **Score**, **Monitoring** (amber pill "⚑ 2 flags", neutral pill "No full screen" or muted "None"), **View details ›**. No start/submit/time columns in the row.
- Clicking a row opens a **centred pop-up card** (shadcn `Dialog`) with: avatar, name, "Guest · joined with code 482 913", Marks "13 / 15 · 87%", Started, Submitted, Time taken, How it ended (Submitted / Time ran out (auto-submitted) / Ended by teacher), Rank "4 of 38", the monitoring timeline (what + time + duration) and the note "Flags are signals, not proof. Review them before taking action." Clean state: "No monitoring events. Stayed in the exam the whole time." Close with ×, Esc or click outside.
- Built in step 5.3 (`features/submissions/`). Decided then (not in the mockup, or changed from it):
  - **Header:** a breadcrumb (screen-reader name "Breadcrumb"): **Analytics** (`/analytics`) / the exam title (the session's Results), then the h1 "Student submissions", the theme toggle and **Export PDF** / **Export Excel**, both in the plain bordered style of tpl-Submission (Results uses the accent style for Export Excel, per tpl-Results). Export Excel (step 5.4) and Export PDF (step 5.5) work as on Results: spinner, `aria-busy` and the 429 toast.
  - **Filters and search:** segmented tabs "All students (38)" / "Flagged (3)" / "No flags" (screen-reader name "Filter students"), from `flagCount` (> 0 is flagged; a student with only "No full screen" is under No flags), and a "Search students" field that filters by name in the browser. Neither is kept in the address. Footer: "Showing 10 of 38 students · click a student to see details", with "Flags are signals, not proof." at the other end, or below it when there is no room (step 6.2). When the filters leave nobody: "No students match these filters."
  - **Rows:** in rank order (as the Students tab). The pill is Badge `amber` with the Flag icon ("2 flags", "1 flag"), as in the mockup, not `warning`. Without flags, a browser without full screen shows a neutral "No full screen" pill, which wraps on phones (step 6.2). Initials take the first letter of every word, at most 3. Each row is a grid; its main button (named after the student, `aria-haspopup="dialog"`) stretches over the whole row. "View details ›" is hidden below 768 px.
  - **Row menu** (§4.7's): only while the session hasn't ended, and only for a student who hasn't submitted: a 44 px "⋯" ("Actions for {name}", column header the screen-reader-only "Actions") with **Let them continue on another device**, no confirm, toast "{name} can continue on another device until 14:42." It uses the socket's `participant:allow-rejoin`. While the session runs the list and the pop-up follow the roster without polling.
  - **Pop-up:** `?student=<participantId>` opens it, also on a direct load (it fetches its own data); closing removes only `student` from the address. Dialog name "Student details". How it ended also reads "Window closed (auto-submitted)" and "Too many monitoring events (auto-submitted)"; "—" before the attempt ends. Started and Submitted read "14:01"; Time taken "11 min 28 s" ("9 s" under a minute). Rank "4 of N", where N counts the students who have a rank (submitted attempts, ranked as on the Students tab); "—" without a rank. The Marks label and percent use `--foreground-sub` (muted text on `--surface` is below 4.5:1). The × is 44 px on phones and 34 px from 768 px.
  - **Monitoring timeline** (step 6.2, `MonitoringTimeline`; the mockup draws only the flags): every event, oldest first. The heading, "Monitoring flags (2)", counts the flags only.
    - Flags are amber rows with the Flag icon: "Left the exam tab", "Left the exam window", "Exited full screen" and "Another device". Each keeps its own row, with "14:05 · 9 s" (the duration left out when unknown).
    - Other events are neutral rows (`--surface`) without an icon: "No full screen", "Tried to copy", "Tried to paste" and "Opened the menu". The same one several times in a row is one row: "Tried to paste · 4 times", "14:05–14:08" (one time when it is the same minute).
    - The note above shows whenever something is listed. With nothing: the clean line, or "Monitoring was off for this exam." when the level was Off.
    - When more flags were counted than kept: "This list is incomplete: only the first 500 monitoring events are kept."
  - **States:** an unknown, foreign or invalid `student` shows the pop-up with "We couldn’t find that." / "This student isn’t in this session."; a failed load "We couldn’t load this student" with **Try again**. Another teacher's session or an unknown one shows the page's not-found state (Results' copy). Nobody joined: "No students yet" / "Students appear here as they join."
- **The teacher never sees the student's per-question answers** anywhere in v1.

---

## 5. Typography

Font: **Plus Jakarta Sans** (weights 400, 500, 600, 700, 800) via `next/font/google`, exposed as `--font-jakarta`. Fallbacks: Inter, system-ui, sans-serif. Numbers in timers and tables use `font-variant-numeric: tabular-nums`.

| Role | Size / weight | Letter spacing | Example |
| --- | --- | --- | --- |
| Hero line 1 | 34 / 500 (mobile 23) | normal | "Online exams," |
| Hero line 2 | 52 / 500 (mobile 32) | normal | "made simple for teachers" |
| Page title | 32 / 700 (28 on pages other than the dashboard, mobile 24) | −0.03em | "Good evening, Dr. Ndiaye" |
| Question (student) | 28 / 700 (mobile 21) | −0.02em | "Which traversal is in order?" |
| Section heading | 20–22 / 700 | −0.02em | "Score distribution" |
| Card title | 16 / 700 | 0 | "Publish checklist" |
| Body | 14 / 500 (student options 18 / 500) | 0 | "Students see only their score after they submit." |
| Label caps | 12 / 700, uppercase | 0.08em | "MULTIPLE CHOICE", "LIVE NOW" |
| Join code | 48–120 / 800 | 0.02em | "482 913" |
| Meta / hint | 12–13 / 500 | 0 | "Edited 2 h ago" |

---

## 6. Components (shadcn/ui based)

| Component | Spec |
| --- | --- |
| Button — primary | 42 px tall (mobile 46), `padding 0 18px`, pill, `--primary` bg, white 14/600 text |
| Button — secondary | Same size, `--card` bg, 1 px `--border`, `--foreground` text |
| Button — soft | `--sky-soft` bg, 1 px `--sky-soft-border`, `--sky-text` text |
| Button — danger | `--danger-solid` bg (`--danger-solid-hover` on hover), white text (End exam now, Delete account confirm) |
| Segmented control / tabs | Track `--surface`, items 32–34 px (44 px on phones), 8–9 px radius, selected item `--segment-active` + shadow, other items `--foreground-sub` (muted text on `--surface` is only 4.3:1) |
| Underline tabs | Results page: 40 px, 2 px bottom border `--sky` on active |
| Switch | 40 × 24 track, 18 px white knob; on = `--sky`, off = `--track` |
| Input | 46 px, 12 px radius, 1.5 px `--input-border`, 15/500 text |
| Card | `--card`, 1 px `--border`, 16 px radius, 20–24 px padding |
| Stat card | Label 13/600 muted, value 28–32/700, trend 12/600 (success green for positive) |
| Answer option (student) | ≥ 62 px tall, 14 px radius, letter badge 30 × 30, 18/500 text |
| Builder option row | 10 px radius, 11 × 14 px padding, radio dot 18 px; correct = success-soft bg + green dot + ✓ |
| Question card (builder) | 16 px radius, `20px 22px` padding, number "01", type + points, "From PDF" chip if imported, Edit action, warning text + `--warning-border` when invalid |
| Pill / badge | §3.3 |
| Progress bar | 6 px tall, pill radius, `--track` bg; sky fill (in progress) or `#10B981` (done) |
| Dialog | shadcn Dialog, 20 px radius, shadow, max 480 px (student details card) |
| Toast | shadcn Sonner, bottom-right desktop, top on mobile |
| Empty state | Lucide icon in 64 px circle (soft bg), title 18/700, body 14, one CTA |
| QR code | `qrcode.react` (SVG), dark modules `#253041` on white, quiet zone 4. `components/common/QrCode.tsx` reads them from `--qr-module` and `--qr-ground`, set once in `:root` and the same in both themes so cameras read it (not in the §3.1 table, which lists colours that change with the theme) |

Charts (results page): plain SVG or Recharts. Bars `--sky`, hover `--sky-text`, 4 px top radius, axis labels 12 px muted, an accessible text label per bar ("9 students scored 60–69 percent").

---

## 7. Icons

- **Lucide** (`lucide-react`) only. 1.75–2 px stroke, 16 px in tables/buttons, 18–20 px in nav, 24 px in empty states.
- Mapping used in the mockups:

| Meaning | Lucide icon |
| --- | --- |
| Overview / Home | `LayoutDashboard` (desktop), `House` (mobile tab) |
| Exams | `FileText` |
| Sessions / live | `Radio` |
| Analytics | `BarChart3` |
| Settings | `Settings` |
| New exam | `Plus` |
| Import | `FileUp` |
| Live / scheduled feature | `Clock` |
| Automatic marking | `Check` |
| Shuffle | `Shuffle` |
| Browser monitoring | `ShieldCheck`; the notice to students `ShieldAlert`; full screen (Strict) `Maximize`; no full screen, or submitted by monitoring, `Info` |
| Analytics & exports | `LineChart` |
| Flag (student) | `Flag` |
| Monitoring flag (teacher) | `Flag` in a warning pill on the roster, an amber one in Submissions (mockups use "⚑"). What isn't a flag has no icon |
| Saved | `CheckCircle2`; Saving `Loader2` (spin); Offline `WifiOff` |
| Theme | `Sun` / `Moon` |
| Copy link | `Copy` |
| 404 | `HelpCircle`; wrong code `SearchX`; not open `Clock`; closed `Lock`; full `Users`; offline `WifiOff` |

---

## 8. Motion, sound and feedback

- Transitions 150–200 ms ease-out. Respect `prefers-reduced-motion` (no slide, no pulse).
- **Saved indicator:** flips to "Saving…" on change, "Saved" within 1 s of server ack.
- **Timer:** updates every second from server time offset (see ARCHITECTURE.md §7). At **60 s left**: pill turns warning colour, a short soft chime plays once (≤ 1 s, ~-12 dB, file `apps/web/public/sounds/one-minute.mp3`), and a visual toast "1 minute left" appears. A mute toggle sits next to the timer. Audio must be unlocked by the student's first click (Start exam) because browsers block autoplay; after a refresh there is no Start click, so the first tap or key press on the page unlocks it. A page loaded with under a minute left shows the warning colour and the toast without the chime. Screen readers hear the time only at 5 min, 1 min and 0 ("5 minutes left", "1 minute left", "Time’s up").
- Live dot on "LIVE NOW" banners pulses (disabled with reduced motion).

---

## 9. Theme

Follows the device by default. The sun/moon button (public navbar, teacher top bar, student exam header) and Settings › Appearance (Light / Dark / System) override it. The choice is saved in localStorage as `gr-theme` (`light` | `dark` | `system`) and applied as the `dark` class on `<html>` by a tiny inline script in `app/layout.tsx` **before first paint**, so there is no flash. Use `next-themes` (`attribute="class"`, `storageKey="gr-theme"`) rather than hand-rolling it. A teacher's Settings choice is also saved on their account (`users.theme`) and applied on sign-in: `ThemeSync` applies it once per teacher per browser (marker `gr-theme-user` in localStorage, removed on sign-out), so the sun/moon button still overrides it for that browser. Students' choice stays in localStorage only.

Every screen exists in both themes in the mockups. Check both before calling a screen done.

## 10. Logo

Working logo from the mockups: a **32 × 32 sky-blue tile** (`#1EA7E1`, 10 px radius) holding a white check mark (Lucide `Check` path `M20 6 9 17l-5-5`, 17 px, stroke 2.8, round caps), next to the wordmark **"Gradify"** in Plus Jakarta Sans 21/800, letter spacing −0.02em (white on navy, `--foreground` on cream). Build it once as `components/brand/Logo.tsx` with `size` and `variant` (`onDark` | `onLight`) props, reading the name from `APP_NAME`. Also export `apps/web/public/favicon.svg` (the tile alone) and `apple-touch-icon.png` (180 px). The name is a working name, so never bake the word into an image.

## 11. Accessibility checklist (WCAG 2.2 AA)

- All text meets 4.5:1 (large text 3:1) in both themes. The token pairs above were chosen for this; check any new pair.
- Full keyboard use: answer options are a `radiogroup`; arrow keys move, Space/Enter selects. Focus ring 2 px `--ring` with 2 px offset, never removed.
- Screen reader labels on icon buttons, timer (`aria-live="polite"` only at 5 min, 1 min, 0), save status (`aria-live="polite"`).
- Charts have a text alternative (the table on the Questions tab).
- Forms: labels tied to inputs, errors linked with `aria-describedby`.
- Test with axe-core in Playwright on every student page and the main teacher pages.

---

## 12. Copy and voice

- Plain, warm, short. Sentence case for buttons and headings ("Create account", not "Create Account").
- Say "exam code" (not PIN), "students" (not candidates), "monitoring" or "browser monitoring" (not "proctoring") in the UI. "Proctoring" is fine in code.
- Explain consequences: "Publishing locks this version. Later edits create a new version, so students who already started are not affected."
- Monitoring copy must stay honest: "Flags are signals, not proof."
- English only in v1. Keep strings in one place per feature (`messages.ts`) so i18n can be added later without a rewrite.
- Product name comes from one config value (`APP_NAME = "Gradify"`, working name). Never hard-code "Gradify" in components.
