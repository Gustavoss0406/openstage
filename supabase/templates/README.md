# Auth emails

The sign-in service's emails, in OpenStage's colours: `<kind>.html` is the
body and `subjects.json` the subject of each kind Supabase Auth sends
(`magic_link` is the sign-in code; `confirmation` is the first one, which makes
the account). The sign-in, first-account and recovery emails carry only the
code (`{{ .Token }}`), which the app asks for: a link would lead to this
computer's engine, which a phone or another computer can't reach.

They are plain HTML with inline styles and tables, as email clients need; the
mark is drawn with table cells, since Gmail and Outlook show no SVG and the
emails load no pictures.

Apply them with the Management API (`PATCH /v1/projects/<ref>/config/auth`,
fields `mailer_subjects_<kind>` and `mailer_templates_<kind>_content`), or paste
them into the dashboard's Auth › Emails. Mail goes out through the project's
SMTP settings (Resend, from `no-reply@openstage.space`).
