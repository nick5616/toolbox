package unwatermark

import (
	"context"
	"fmt"
	"image"
	"io"
	"os"
	"path/filepath"

	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/tiff"

	"toolbox/core"
	"toolbox/core/imaging"
)

// pictureSize is a picture's upright size.
func pictureSize(ctx context.Context, path string) (image.Point, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return image.Point{}, err
	}
	f, err := os.Open(readable)
	if err != nil {
		return image.Point{}, core.Errorf(core.CodeNotFound, "%s doesn't exist", filepath.Base(path))
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return image.Point{}, core.Errorf(core.CodeValidation, "%s isn't a picture this tool can read", filepath.Base(path))
	}
	if o := imaging.Orientation(readable); o >= 5 {
		return image.Pt(cfg.Height, cfg.Width), nil
	}
	return image.Pt(cfg.Width, cfg.Height), nil
}

// decodeOriented reads an upright picture (HEIC through the shared
// converter, EXIF orientation applied).
func decodeOriented(ctx context.Context, path string) (image.Image, error) {
	readable, err := imaging.ToReadable(ctx, path)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(readable)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "%s doesn't exist", filepath.Base(path))
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "%s isn't a picture this tool can read", filepath.Base(path))
	}
	if int64(cfg.Width)*int64(cfg.Height) > imaging.MaxPixels {
		return nil, core.Errorf(core.CodeValidation, "%s is too large", filepath.Base(path))
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, fmt.Errorf("rewind %s: %w", readable, err)
	}
	img, _, err := image.Decode(f)
	if err != nil {
		return nil, core.Errorf(core.CodeValidation, "Couldn't read %s", filepath.Base(path)).WithCause(err)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if o := imaging.Orientation(readable); o > 1 {
		img = imaging.Orient(img, o)
	}
	return img, nil
}

// decodeNRGBA reads an upright picture as a writable NRGBA at origin 0,0.
func decodeNRGBA(ctx context.Context, path string) (*image.NRGBA, error) {
	img, err := decodeOriented(ctx, path)
	if err != nil {
		return nil, err
	}
	return asNRGBA0(img), nil
}

func asNRGBA0(img image.Image) *image.NRGBA {
	b := img.Bounds()
	if n, ok := img.(*image.NRGBA); ok && b.Min == (image.Point{}) {
		return n
	}
	n := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(n, n.Bounds(), img, b.Min, draw.Src)
	return n
}
