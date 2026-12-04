# sample-repo manual completeness audit

After reading every module end to end, this lists every occurrence of the five target functions in each module. The format is fixed and parsed by tests:
`- target | path:line | kind | note`. Kinds: DEF definition, IMPORT import, CALL a call to the target (counts toward the answer), NOT a same-named call or mention that is not the target (does not count).
Alias calls are written as `alias aliasname` in the note. Every call is on a single line; there is no dynamic dispatch, getattr or decorator.

## audit.py
- audit_event | audit.py:4 | DEF | target definition

## billing.py
- normalize_name | billing.py:1 | IMPORT | from text_utils
- compute_total | billing.py:4 | DEF | target definition
- normalize_name | billing.py:9 | CALL | invoice_label calls text_utils.normalize_name
- compute_total | billing.py:13 | CALL | invoice_total calls compute_total in the same module

## cli.py
- normalize_name | cli.py:2 | IMPORT | from text_utils
- load_config | cli.py:6 | CALL | cfg.load_config via `import config as cfg`
- normalize_name | cli.py:7 | CALL | calls text_utils.normalize_name

## config.py
- load_config | config.py:4 | DEF | target definition

## legacy.py (same-name distractors)
- load_config | legacy.py:1 | NOT | mentioned in a comment
- normalize_name | legacy.py:2 | NOT | legacy's own same-named function, not the one from text_utils
- send_notice | legacy.py:7 | NOT | same-named method definition on Mailer
- send_notice | legacy.py:11 | NOT | self.send_notice, calls the Mailer method
- audit_event | legacy.py:15 | NOT | mentioned in a string
- compute_total | legacy.py:15 | NOT | mentioned in a string
- normalize_name | legacy.py:16 | NOT | calls legacy's own normalize_name in this module

## notify.py
- audit_event | notify.py:1 | IMPORT | from audit
- send_notice | notify.py:4 | DEF | target definition
- audit_event | notify.py:5 | CALL | audit_event called inside send_notice

## orders.py
- compute_total | orders.py:2 | IMPORT | imported and aliased as total_of
- send_notice | orders.py:3 | IMPORT | from notify
- compute_total | orders.py:7 | CALL | alias total_of
- send_notice | orders.py:8 | CALL | calls notify.send_notice
- audit_event | orders.py:9 | CALL | audit.audit_event via `import audit`

## text_utils.py
- normalize_name | text_utils.py:1 | DEF | target definition
- normalize_name | text_utils.py:6 | CALL | called inside slugify

## Summary (matches the question set's answers)
- normalize_name: billing.py:9, cli.py:7, text_utils.py:6
- compute_total: billing.py:13, orders.py:7
- send_notice: orders.py:8
- load_config: cli.py:6
- audit_event: notify.py:5, orders.py:9
