#!/bin/sh
set -eu
project=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
sandbox=$(mktemp -d /tmp/traffic-history-tests.XXXXXXXX)
cleanup() {
	case "$sandbox" in /tmp/traffic-history-tests.????????) rm -rf -- "$sandbox" ;; esac
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$sandbox/tmp" "$sandbox/etc"
validator=$project/root/usr/share/traffic-history/import.awk
sed -e "s|/etc/traffic-history|$sandbox/etc|g" \
	-e "s|/usr/share/traffic-history/import.awk|$validator|g" \
	-e "s|/tmp/traffic-history-import|$sandbox/tmp/traffic-history-import|g" \
	-e "s|stage=/tmp/|stage=$sandbox/tmp/|g" \
	"$project/root/usr/libexec/traffic-history-import" > "$sandbox/import"
state=$sandbox/etc/imports.tsv
run() { sh "$sandbox/import" "$@"; }
expect_fail() {
	if run "$@" > "$sandbox/stdout" 2> "$sandbox/stderr"; then
		printf 'Expected failure: %s\n' "$1" >&2; exit 1
	fi
}
unchanged() { cmp "$state" "$sandbox/snapshot"; }
one=$(printf '2024-02-29\teth0\t100\t20\n')
two=$(printf '2026-10-01\twwand0\t10\t2\n')

token=$(run begin)
run append "$token" 0 "$one"
run append "$token" 0 "$one" # Retried chunks replace the same part.
run append "$token" 1 "$two"
run commit "$token" 2
cp "$state" "$sandbox/snapshot"
awk -v mode=json -f "$validator" "$state" > "$sandbox/state.json"
grep -Fq '"device":"eth0","rx":100,"tx":20' "$sandbox/state.json"
[ ! -d "$sandbox/tmp/$token" ]

# The receipt depends on canonical records, not filename, chunk size or row order.
token=$(run begin)
run append "$token" 0 "$(printf '%s\n%s\n' "$two" "$one")"
expect_fail commit "$token" 1
grep -q 'already been imported' "$sandbox/stderr"
unchanged
run abort "$token"

# Same dates add; earlier dates, zero counts and missing interface dates survive.
printf 'native database must remain untouched\n' > "$sandbox/etc/vnstat.db"
token=$(run begin)
run append "$token" 0 "$(printf '2024-02-29\teth0\t50\t5\n2023-12-31\twwand0\t0\t0\n')"
run commit "$token" 1
awk -v mode=json -f "$validator" "$state" > "$sandbox/state.json"
grep -Fq '"device":"eth0","rx":150,"tx":25' "$sandbox/state.json"
grep -Fq '"date":"2023-12-31","device":"wwand0","rx":0,"tx":0' "$sandbox/state.json"
cmp "$state.bak" "$sandbox/snapshot"
grep -Fxq 'native database must remain untouched' "$sandbox/etc/vnstat.db"
cp "$state" "$sandbox/snapshot"

token=$(run begin)
expect_fail append "$token" 0 "$(printf '2026-02-29\teth0\t1\t1\n')"
expect_fail append "$token" 0 "$(printf '2026-10-02\teth0\t-1\t1\n')"
expect_fail append "$token" 0 "$(printf '2026-10-02\teth0\t1.5\t1\n')"
expect_fail append "$token" 0 "$(printf '2026-10-02\teth0\t9007199254740992\t1\n')"
expect_fail append "$token" 0 "$(printf '2026-10-02\tbad/device\t1\t1\n')"
expect_fail append "$token" 0 "$(printf '# updated 0\n2026-10-02\teth0\t1\t1\n')"
run abort "$token"
unchanged
expect_fail abort '../outside'
expect_fail begin extra

# Overflow, cross-chunk duplicates and missing chunks never commit partial bytes.
token=$(run begin)
run append "$token" 0 "$(printf '2024-02-29\teth0\t9007199254740991\t0\n')"
expect_fail commit "$token" 1
unchanged
run abort "$token"
token=$(run begin)
run append "$token" 0 "$one"
run append "$token" 1 "$one"
expect_fail commit "$token" 2
unchanged
run abort "$token"
token=$(run begin)
run append "$token" 0 "$one"
expect_fail commit "$token" 2
unchanged
run abort "$token"

# A corrupted persistent store must cause a read failure rather than hide history.
printf '2026-13-01\teth0\t1\t1\n' > "$sandbox/bad-state"
if awk -v mode=json -f "$validator" "$sandbox/bad-state" > /dev/null 2>&1; then exit 1; fi

# Exercise the service call signatures with the same strict shift as procd.
(
	. "$project/root/etc/init.d/traffic_history"
	config_load() { :; }
	config_get_bool() { enabled=1; }
	prepare_database() { :; }
	procd_open_instance() { [ "$#" = 1 ]; [ "$1" = main ]; shift; }
	procd_set_param() { :; }
	procd_close_instance() { :; }
	procd_send_signal() { [ "$#" = 3 ]; [ "$1/$2/$3" = traffic_history/main/HUP ]; }
	start_service
	reload_service
)

# The installer starts a new service and restarts an existing one.
cat > "$sandbox/service" <<'EOF'
#!/bin/sh
printf '%s\n' "$1" >> "$TEST_SERVICE_LOG"
[ "$1" != running ] || [ -f "$TEST_SERVICE_RUNNING" ]
EOF
printf '#!/bin/sh\nexit 0\n' > "$sandbox/rpcd"
chmod 755 "$sandbox/service" "$sandbox/rpcd"
sed -e "s|/etc/init.d/traffic_history|$sandbox/service|g" \
	-e "s|/etc/init.d/rpcd|$sandbox/rpcd|g" \
	-e "s|/tmp/luci-indexcache|$sandbox/tmp/luci-indexcache|g" \
	"$project/root/usr/libexec/traffic-history-install" > "$sandbox/install"
export TEST_SERVICE_LOG=$sandbox/service.log TEST_SERVICE_RUNNING=$sandbox/running
sh "$sandbox/install"
grep -Fxq start "$TEST_SERVICE_LOG"
if grep -Fxq restart "$TEST_SERVICE_LOG"; then exit 1; fi
: > "$TEST_SERVICE_LOG"
: > "$TEST_SERVICE_RUNNING"
sh "$sandbox/install"
grep -Fxq restart "$TEST_SERVICE_LOG"
if grep -Fxq start "$TEST_SERVICE_LOG"; then exit 1; fi
printf 'Backend additive merge, validation, atomicity, receipts, backup, service signatures and install paths passed\n'
