package physical

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"regexp"
	"strings"
	"testing"
)

func cubePackage(t *testing.T, lim Limits) ([]byte, *Mesh) {
	t.Helper()
	var m Mesh
	cube(&m, -1.25, 0.1, 0, 2.5)
	// Values that need every digit to round-trip.
	m.V[0] = -1.2500000000000002
	var buf bytes.Buffer
	err := Write3MF(&buf, &m, PackageInfo{
		Title:     "Cube & <fixture>",
		Settings:  []byte(`{"version":1,"note":"a \"quoted\" <tag>"}`),
		Translate: [2]float64{128, 128},
	}, lim)
	if err != nil {
		t.Fatal(err)
	}
	return buf.Bytes(), &m
}

func TestThreeMFRoundTripsExactly(t *testing.T) {
	data, m := cubePackage(t, DefaultLimits)
	got, info, err := Read3MF(data)
	if err != nil {
		t.Fatal(err)
	}
	if info.Unit != "millimeter" {
		t.Errorf("unit %q", info.Unit)
	}
	if info.Transform != "1 0 0 0 1 0 0 0 1 128 128 0" {
		t.Errorf("transform %q", info.Transform)
	}
	if info.Title != "Cube & <fixture>" || !strings.Contains(info.Settings, `"note":"a \"quoted\" <tag>"`) {
		t.Errorf("metadata %q %q", info.Title, info.Settings)
	}
	if len(got.V) != len(m.V) || len(got.T) != len(m.T) {
		t.Fatalf("sizes %d %d", len(got.V), len(got.T))
	}
	for k := range m.V {
		if got.V[k] != m.V[k] {
			t.Fatalf("coordinate %d: %v, wrote %v", k, got.V[k], m.V[k])
		}
	}
	for k := range m.T {
		if got.T[k] != m.T[k] {
			t.Fatalf("index %d", k)
		}
	}
	if r := Check(got, DefaultLimits); !r.Valid() {
		t.Errorf("read back invalid: %+v", r)
	}
}

// The package holds exactly the three core parts, with their content
// types and the start relationship, and every part is well-formed XML.
func TestThreeMFPackageParts(t *testing.T) {
	data, _ := cubePackage(t, DefaultLimits)
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]string{}
	for _, f := range z.File {
		r, _ := f.Open()
		b, _ := io.ReadAll(r)
		names[f.Name] = string(b)
		d := xml.NewDecoder(bytes.NewReader(b))
		for {
			if _, err := d.Token(); err == io.EOF {
				break
			} else if err != nil {
				t.Fatalf("%s: %v", f.Name, err)
			}
		}
	}
	for _, want := range []string{"[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"} {
		if _, ok := names[want]; !ok {
			t.Errorf("missing %s", want)
		}
	}
	if len(names) != 3 {
		t.Errorf("parts %v", len(names))
	}
	if !strings.Contains(names["[Content_Types].xml"], `ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"`) {
		t.Error("model content type")
	}
	if !strings.Contains(names["_rels/.rels"], `Target="/3D/3dmodel.model"`) ||
		!strings.Contains(names["_rels/.rels"], `Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"`) {
		t.Error("start relationship")
	}
	if !strings.Contains(names["3D/3dmodel.model"], `xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"`) {
		t.Error("core namespace")
	}
}

func TestThreeMFIsDeterministicAndBounded(t *testing.T) {
	a, _ := cubePackage(t, DefaultLimits)
	b, _ := cubePackage(t, DefaultLimits)
	if !bytes.Equal(a, b) {
		t.Error("two writes differ")
	}
	var m Mesh
	cube(&m, 0, 0, 0, 1)
	lim := DefaultLimits
	lim.Package = 200
	if err := Write3MF(io.Discard, &m, PackageInfo{}, lim); err == nil {
		t.Error("package ceiling not enforced")
	}
}

// Text and attributes escape only with the five named entities:
// lib3mf's reader refuses numeric character references such as &#34;,
// which Go's encoder writes for quotes.
func TestThreeMFUsesNamedEntitiesOnly(t *testing.T) {
	data, _ := cubePackage(t, DefaultLimits)
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range z.File {
		r, _ := f.Open()
		b, _ := io.ReadAll(r)
		if i := bytes.Index(b, []byte("&#")); i >= 0 {
			t.Errorf("%s holds a numeric character reference: %q", f.Name, b[i:min(len(b), i+8)])
		}
		if !strings.Contains(string(b), "&quot;") && f.Name == "3D/3dmodel.model" {
			t.Errorf("%s: the settings' quotes are not escaped as &quot;", f.Name)
		}
	}
}

// packageParts reads every zip entry of a package by name.
func packageParts(t *testing.T, data []byte) map[string]string {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, f := range z.File {
		r, _ := f.Open()
		b, _ := io.ReadAll(r)
		r.Close()
		out[f.Name] = string(b)
	}
	return out
}

// longestMetadata is the longest metadata text in a model as written,
// entities and all: what lib3mf's reader holds in one buffer.
func longestMetadata(model string) (name string, n int) {
	for _, m := range regexp.MustCompile(`<metadata name="([^"]*)">([^<]*)</metadata>`).FindAllStringSubmatch(model, -1) {
		if len(m[2]) > n {
			name, n = m[1], len(m[2])
		}
	}
	return name, n
}

// A settings value of n written bytes: JSON whose quotes escape as
// &quot;, six bytes each.
func settingsOf(n int) []byte {
	pad := n - len(`&quot;s&quot;:&quot;&quot;}`) - 1
	return []byte(`{"s":"` + strings.Repeat("x", pad) + `"}`)
}

// lib3mf's strict reader refuses a metadata text of about 64 KiB (#744):
// a value written longer than MaxMetadataText goes into a part of its
// own, related from the model, and Read3MF reads it back from there. A
// value at the limit stays in the model, as every smaller one always has.
func TestThreeMFLongMetadataInItsOwnPart(t *testing.T) {
	var m Mesh
	cube(&m, 0, 0, 0, 1)
	write := func(info PackageInfo) []byte {
		var buf bytes.Buffer
		if err := Write3MF(&buf, &m, info, DefaultLimits); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	at := settingsOf(MaxMetadataText)
	if n := len(escape(string(at))); n != MaxMetadataText {
		t.Fatalf("fixture writes %d bytes", n)
	}
	parts := packageParts(t, write(PackageInfo{Title: "At the limit", Settings: at}))
	if len(parts) != 3 {
		t.Fatalf("at the limit: parts %v", len(parts))
	}
	if name, n := longestMetadata(parts["3D/3dmodel.model"]); name != "tg:settings" || n != MaxMetadataText {
		t.Fatalf("at the limit: longest metadata %s, %d bytes", name, n)
	}

	past := settingsOf(MaxMetadataText + 1)
	source := []byte(`{"kind":"small"}`)
	data := write(PackageInfo{Title: "Past the limit", Settings: past, Source: source})
	parts = packageParts(t, data)
	model := parts["3D/3dmodel.model"]
	if strings.Contains(model, `name="tg:settings"`) {
		t.Error("the long settings are still metadata")
	}
	if name, n := longestMetadata(model); n > MaxMetadataText {
		t.Errorf("metadata %s is %d bytes", name, n)
	}
	if !strings.Contains(model, `<metadata name="tg:source">{&quot;kind&quot;:&quot;small&quot;}</metadata>`) {
		t.Error("a short value left the model")
	}
	if got := parts["Metadata/tangent-garden/settings.json"]; got != string(past) {
		t.Fatalf("settings part holds %d bytes, want the %d of the settings", len(got), len(past))
	}
	rels := parts["3D/_rels/3dmodel.model.rels"]
	if !strings.Contains(rels, `<Relationship Target="/Metadata/tangent-garden/settings.json" Id="rel0" Type="https://tangent-garden.isaacvelando.com/3mf/2026/settings"/>`) {
		t.Errorf("model relationships %s", rels)
	}
	if !strings.Contains(parts["[Content_Types].xml"], `<Default Extension="json" ContentType="application/json"/>`) {
		t.Errorf("content types %s", parts["[Content_Types].xml"])
	}
	for name, body := range parts {
		if strings.HasSuffix(name, ".json") {
			continue
		}
		d := xml.NewDecoder(strings.NewReader(body))
		for {
			if _, err := d.Token(); err == io.EOF {
				break
			} else if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
		}
	}
	_, info, err := Read3MF(data)
	if err != nil {
		t.Fatal(err)
	}
	if info.Settings != string(past) || info.Source != string(source) || info.Title != "Past the limit" {
		t.Errorf("read back %d bytes of settings, source %q, title %q", len(info.Settings), info.Source, info.Title)
	}
}

// Every long record moves on its own, in each kind of package: the
// settings, source and assembly of objects printed apart, and a
// pre-colored package's beside its slicer config.
func TestThreeMFLongRecordsInEveryPackage(t *testing.T) {
	var m Mesh
	cube(&m, 0, 0, 0, 1)
	long := settingsOf(MaxMetadataText + 100)
	var buf bytes.Buffer
	if err := Write3MFObjects(&buf, []Object3MF{{Name: "One", Parts: []*Mesh{&m}}}, PackageInfo{Title: "Pieces", Settings: long}, long, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	parts := packageParts(t, buf.Bytes())
	if _, n := longestMetadata(parts["3D/3dmodel.model"]); n > MaxMetadataText {
		t.Errorf("pieces: metadata of %d bytes", n)
	}
	for _, name := range []string{"settings", "assembly"} {
		if parts["Metadata/tangent-garden/"+name+".json"] != string(long) {
			t.Errorf("pieces: no %s part", name)
		}
	}
	_, info, err := Read3MF(buf.Bytes())
	if err != nil || info.Settings != string(long) || info.Assembly != string(long) || len(info.Items) != 1 {
		t.Fatalf("pieces read back: %v, %d %d bytes, %d items", err, len(info.Settings), len(info.Assembly), len(info.Items))
	}

	buf.Reset()
	if err := writeColored3MF(&buf, []coloredPart{{mesh: &m, name: "Floor", filament: 1}}, PackageInfo{Title: "Colored", Settings: []byte(`{}`), Source: long}, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	parts = packageParts(t, buf.Bytes())
	if parts["Metadata/tangent-garden/source.json"] != string(long) || parts["Metadata/model_settings.config"] == "" {
		t.Errorf("colored parts %v", len(parts))
	}
	ct := parts["[Content_Types].xml"]
	if !strings.Contains(ct, `<Default Extension="config" ContentType="application/xml"/><Default Extension="json" ContentType="application/json"/>`) {
		t.Errorf("colored content types %s", ct)
	}
	_, info, err = Read3MF(buf.Bytes())
	if err != nil || info.Source != string(long) || info.Settings != "{}" {
		t.Fatalf("colored read back: %v, %d bytes of source", err, len(info.Source))
	}
}

// A relationship to a part the package lacks is an error, not settings
// silently missing.
func TestThreeMFMissingRecordPart(t *testing.T) {
	var m Mesh
	cube(&m, 0, 0, 0, 1)
	var buf bytes.Buffer
	if err := Write3MF(&buf, &m, PackageInfo{Settings: settingsOf(MaxMetadataText + 1)}, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	parts := packageParts(t, buf.Bytes())
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for name, body := range parts {
		if strings.HasSuffix(name, ".json") {
			continue
		}
		f, _ := z.Create(name)
		f.Write([]byte(body))
	}
	z.Close()
	if _, _, err := Read3MF(out.Bytes()); err == nil {
		t.Fatal("read a package whose settings part is missing")
	}
}
