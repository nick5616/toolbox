package motw

import (
	"os"
	"strings"
)

const stream = ":Zone.Identifier"

func forURL(url, referrer string) Mark {
	var b strings.Builder
	b.WriteString("[ZoneTransfer]\r\nZoneId=3\r\n")
	if referrer != "" {
		b.WriteString("ReferrerUrl=" + oneLine(referrer) + "\r\n")
	}
	if url != "" {
		b.WriteString("HostUrl=" + oneLine(url) + "\r\n")
	}
	return Mark{Data: []byte(b.String())}
}

func oneLine(s string) string { return strings.NewReplacer("\r", "", "\n", "").Replace(s) }

func read(path string) (Mark, bool) {
	b, err := os.ReadFile(path + stream)
	if err != nil || len(b) == 0 || len(b) > 64<<10 {
		return Mark{}, false
	}
	return Mark{Data: b}, true
}

func write(path string, m Mark) error { return os.WriteFile(path+stream, m.Data, 0o644) }
