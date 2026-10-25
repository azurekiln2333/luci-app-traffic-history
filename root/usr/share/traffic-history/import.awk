# Shared validation, atomic merge input, and JSON serialization for imported bytes.
BEGIN { FS = OFS = "\t"; max = 9007199254740991; failed = 0 }
function invalid(message) {
	print "Invalid traffic import: " message > "/dev/stderr"
	failed = 1
	exit 1
}
function valid_date(value, y, m, d, days) {
	if (value !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/) return 0
	y = substr(value, 1, 4) + 0; m = substr(value, 6, 2) + 0; d = substr(value, 9, 2) + 0
	if (y < 1970 || m < 1 || m > 12 || d < 1) return 0
	days = (m == 2 ? 28 + (y % 4 == 0 && (y % 100 != 0 || y % 400 == 0)) : (m == 4 || m == 6 || m == 9 || m == 11 ? 30 : 31))
	return d <= days
}
/^# updated [0-9]+$/ {
	if (mode == "payload") invalid("unexpected metadata")
	updated = substr($0, 11) + 0
	next
}
/^# sha256 [0-9a-f]+$/ {
	if (mode == "payload" || length($0) != 73) invalid("invalid receipt")
	receipts[$0] = 1
	next
}
{
	if (NF != 4 || !valid_date($1) || length($2) > 15 || $2 !~ /^[a-zA-Z0-9_.:-]+$/)
		invalid("invalid date, device or column count")
	if ($3 !~ /^(0|[1-9][0-9]*)$/ || $4 !~ /^(0|[1-9][0-9]*)$/ || $3 + 0 > max || $4 + 0 > max)
		invalid("byte counts must be nonnegative safe integers")
	key = $1 SUBSEP $2
	if (seen[FILENAME SUBSEP key]++) invalid("duplicate device and date")
	if (++count > 200000) invalid("too many records")
	rx[key] += $3; tx[key] += $4; dates[key] = $1; devices[key] = $2
	device_rx[$2] += $3; device_tx[$2] += $4
	if (rx[key] > max || tx[key] > max || device_rx[$2] > max || device_tx[$2] > max)
		invalid("byte count overflow")
}
END {
	if (failed) exit 1
	if (mode == "payload") {
		if (!count) { print "Invalid traffic import: no records" > "/dev/stderr"; exit 1 }
	} else if (mode == "json") {
		printf "{\"updated\":%.0f,\"records\":[", updated
		separator = ""
		for (key in rx) {
			printf "%s{\"date\":\"%s\",\"device\":\"%s\",\"rx\":%.0f,\"tx\":%.0f}", separator, dates[key], devices[key], rx[key], tx[key]
			separator = ","
		}
		print "]}"
	} else if (mode == "merge") {
		for (receipt in receipts) print receipt
		for (key in rx) printf "%s\t%s\t%.0f\t%.0f\n", dates[key], devices[key], rx[key], tx[key]
	}
}
