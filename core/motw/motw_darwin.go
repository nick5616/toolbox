package motw

import (
	"fmt"
	"strconv"
	"time"

	"golang.org/x/sys/unix"
)

const attr = "com.apple.quarantine"

// forURL: flags 0083 (downloaded, user-approval needed), the time, the agent.
func forURL(_, _ string) Mark {
	return Mark{Data: []byte(fmt.Sprintf("0083;%s;Toolbox;", strconv.FormatInt(time.Now().Unix(), 16)))}
}

func read(path string) (Mark, bool) {
	buf := make([]byte, 1024)
	n, err := unix.Getxattr(path, attr, buf)
	if err != nil || n <= 0 {
		return Mark{}, false
	}
	return Mark{Data: buf[:n]}, true
}

func write(path string, m Mark) error { return unix.Setxattr(path, attr, m.Data, 0) }
