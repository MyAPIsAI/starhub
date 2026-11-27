package channel

import (
	"bufio"
	"bytes"
	"errors"
	"io"
)

var ErrSSELimit = errors.New("SSE response exceeds the read budget")

// RawSSEFrame preserves wire bytes independently of its parsed data payload.
// Metadata-only lines are returned immediately so heartbeats can be flushed.
type RawSSEFrame struct {
	Raw, Data []byte
}

type RawSSEReader struct {
	r                     *bufio.Reader
	remaining, frameLimit int
}

func NewRawSSEReader(r io.Reader, frameLimit, totalLimit int) *RawSSEReader {
	return &RawSSEReader{r: bufio.NewReader(io.LimitReader(r, int64(totalLimit)+1)), remaining: totalLimit, frameLimit: frameLimit}
}

// Next observes a complete data event before its raw bytes are forwarded.
// Partial bytes are returned with read errors, but are never parsed as events.
func (s *RawSSEReader) Next() (RawSSEFrame, error) {
	var frame RawSSEFrame
	haveData := false
	for {
		start := len(frame.Raw)
		var readErr error
		for {
			part, err := s.r.ReadSlice('\n')
			if len(part) > s.remaining || len(part) > s.frameLimit-len(frame.Raw) {
				return frame, ErrSSELimit
			}
			s.remaining -= len(part)
			frame.Raw = append(frame.Raw, part...)
			if err != bufio.ErrBufferFull {
				readErr = err
				break
			}
		}
		if readErr != nil && readErr != io.EOF {
			frame.Data = nil
			return frame, readErr
		}
		line := bytes.TrimSuffix(bytes.TrimSuffix(frame.Raw[start:], []byte("\n")), []byte("\r"))
		if bytes.HasPrefix(line, []byte("data:")) || bytes.Equal(line, []byte("data")) {
			value := []byte(nil)
			if len(line) >= 5 {
				value = bytes.TrimPrefix(line[5:], []byte(" "))
			}
			if haveData {
				frame.Data = append(frame.Data, '\n')
			} else {
				frame.Data = make([]byte, 0, len(value))
			}
			frame.Data = append(frame.Data, value...)
			haveData = true
		}
		if readErr == io.EOF {
			if len(frame.Raw) > 0 {
				return frame, nil
			}
			return frame, io.EOF
		}
		if len(line) == 0 || !haveData {
			return frame, nil
		}
	}
}
