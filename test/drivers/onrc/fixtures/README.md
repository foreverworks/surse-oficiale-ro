# onrc fixtures

`*.html` are copies of onrc.ro pages as the Internet Archive stored them (`id_` form, the original bytes),
named by the capture's timestamp. The only change: the e-mail addresses in the site's header, footer and
menus are replaced with `someone@example.com` (the article body holds none). `maintenance.html` is the
374-byte page onrc.ro answered with, HTTP 200, on 2026-12-13.

`*.expected.json` are the expected parse of three of them, written by reading the page, not copied from the
parser's output.
