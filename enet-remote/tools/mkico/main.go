// mkico는 여러 크기의 PNG를 하나의 Windows 아이콘(.ico)으로 묶는 빌드 도구입니다.
//
//	go run ./tools/mkico -o build/a.ico build/icons/a-16.png build/icons/a-32.png ...
//
// 64px 이하는 32비트 비트맵(모든 Windows·설치 프로그램 도구가 읽음)으로,
// 그보다 큰 것은 PNG 그대로 넣습니다(Windows Vista 이후 지원, 파일이 작음).
package main

import (
	"bytes"
	"encoding/binary"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"sort"
)

type entry struct {
	size int
	data []byte
}

func main() {
	out := flag.String("o", "", "만들 .ico 파일")
	flag.Parse()
	if *out == "" || flag.NArg() == 0 {
		fmt.Fprintln(os.Stderr, "사용법: mkico -o 결과.ico 그림1.png 그림2.png ...")
		os.Exit(2)
	}
	var entries []entry
	for _, p := range flag.Args() {
		raw, err := os.ReadFile(p)
		if err != nil {
			fail(err)
		}
		img, err := png.Decode(bytes.NewReader(raw))
		if err != nil {
			fail(fmt.Errorf("%s: %w", p, err))
		}
		b := img.Bounds()
		if b.Dx() != b.Dy() || b.Dx() > 256 {
			fail(fmt.Errorf("%s: 정사각형이고 256px 이하여야 합니다 (%dx%d)", p, b.Dx(), b.Dy()))
		}
		e := entry{size: b.Dx()}
		if e.size > 64 {
			e.data = raw
		} else {
			e.data = dib(img)
		}
		entries = append(entries, e)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].size < entries[j].size })

	var buf bytes.Buffer
	le := binary.LittleEndian
	w16 := func(v uint16) { _ = binary.Write(&buf, le, v) }
	w32 := func(v uint32) { _ = binary.Write(&buf, le, v) }
	w16(0)
	w16(1) // 아이콘
	w16(uint16(len(entries)))
	offset := 6 + 16*len(entries)
	for _, e := range entries {
		dim := byte(e.size)
		if e.size == 256 {
			dim = 0
		}
		buf.WriteByte(dim)
		buf.WriteByte(dim)
		buf.WriteByte(0) // 팔레트 색 수
		buf.WriteByte(0)
		w16(1)  // 면
		w16(32) // 색 깊이
		w32(uint32(len(e.data)))
		w32(uint32(offset))
		offset += len(e.data)
	}
	for _, e := range entries {
		buf.Write(e.data)
	}
	if err := os.WriteFile(*out, buf.Bytes(), 0o644); err != nil {
		fail(err)
	}
	fmt.Printf("%s: %d개 크기, %d바이트\n", *out, len(entries), buf.Len())
}

// dib는 아이콘 안에 넣는 32비트 BGRA 비트맵(아래 줄부터)과 1비트 투명 마스크를 만듭니다.
func dib(img image.Image) []byte {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	maskRow := ((w + 31) / 32) * 4
	var buf bytes.Buffer
	le := binary.LittleEndian
	hdr := []any{
		uint32(40), int32(w), int32(h * 2), uint16(1), uint16(32), uint32(0),
		uint32(w*h*4 + maskRow*h), int32(0), int32(0), uint32(0), uint32(0),
	}
	for _, v := range hdr {
		_ = binary.Write(&buf, le, v)
	}
	mask := make([]byte, maskRow*h)
	for y := h - 1; y >= 0; y-- {
		row := h - 1 - y
		for x := 0; x < w; x++ {
			c := color.NRGBAModel.Convert(img.At(b.Min.X+x, b.Min.Y+y)).(color.NRGBA)
			buf.Write([]byte{c.B, c.G, c.R, c.A})
			if c.A == 0 {
				mask[row*maskRow+x/8] |= 0x80 >> (x % 8)
			}
		}
	}
	buf.Write(mask)
	return buf.Bytes()
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "오류:", err)
	os.Exit(1)
}
