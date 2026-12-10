package service

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"strings"

	"starhub/relay/dto"
)

const imageProbeResponseLimit = 16 << 20
const imageProbePreviewLimit = 2 << 20
const imageProbePixelLimit = 16 << 20

func parseImageProbeResponse(data []byte, key string, result *ProbeResult) (int64, error) {
	urls, b64s, _, err := dto.WalkImageResponse(data, func(entry dto.ImageEntryRaw) error {
		var url string
		if len(entry.URL) > 0 && json.Unmarshal(entry.URL, &url) == nil && url != "" {
			if ImageProbeURL(url) != "" && (key == "" || !strings.Contains(url, key)) && result.ImageURL == "" {
				result.ImageURL = url
				result.PreviewStatus = "url"
			}
		}
		var encoded string
		if len(entry.B64) == 0 || json.Unmarshal(entry.B64, &encoded) != nil || encoded == "" {
			return nil
		}
		decodedBytes, err := io.Copy(io.Discard, base64.NewDecoder(base64.StdEncoding, strings.NewReader(encoded)))
		if err != nil || decodedBytes == 0 {
			return errors.New("invalid image data")
		}
		if result.ImageURL != "" || result.ImageData != "" {
			return nil
		}
		if decodedBytes > imageProbePreviewLimit {
			result.PreviewStatus = "too_large"
			return nil
		}
		decoded, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return err
		}
		config, format, err := image.DecodeConfig(bytes.NewReader(decoded))
		if err != nil {
			result.PreviewStatus = "unsupported_format"
			return nil
		}
		if config.Width <= 0 || config.Height <= 0 || config.Width > 8192 || config.Height > 8192 || int64(config.Width)*int64(config.Height) > imageProbePixelLimit {
			result.PreviewStatus = "too_large"
			return nil
		}
		if format != "png" && format != "jpeg" {
			result.PreviewStatus = "unsupported_format"
			return nil
		}
		result.ImageData = "data:image/" + format + ";base64," + base64.StdEncoding.EncodeToString(decoded)
		result.PreviewStatus = "inline"
		return nil
	})
	if err != nil || max(urls, b64s) == 0 {
		result.ImageURL, result.ImageData = "", ""
		return 0, errors.New("invalid image response")
	}
	return int64(max(urls, b64s)), nil
}
