package physical

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"slices"
	"strconv"
	"strings"
	"time"
)

// PackageInfo is what a 3MF package carries beside its mesh: a title,
// the reproducible settings as JSON, in the model's tg:settings metadata
// (or a part of its own, past MaxMetadataText),
// and the build item's translation, placing the object on a printer's bed.
// Source, when present, is the source's own record of what the solid was
// made from (a 4D section's incidence, or a framework's joints), as
// tg:source.
type PackageInfo struct {
	Title     string
	Settings  []byte
	Source    []byte
	Translate [2]float64
	// Detail, when present, is a detail's record (CutDetail): the region
	// it was cut by and where each piece sat in the whole, as tg:detail.
	Detail []byte
}

// ReadInfo is what Read3MF finds beside the mesh.
type ReadInfo struct {
	Unit, Transform, Title, Settings string
	// Source is the tg:source metadata, when present.
	Source string
	// Assembly is the tg:assembly metadata, when present.
	Assembly string
	// Detail is the tg:detail metadata, when present.
	Detail string
	// Parts counts the mesh objects, read as one mesh.
	Parts int
	// Objects are the resources in order, and Items the build items.
	Objects []ReadObject
	Items   []ReadItem
}

// ReadObject is one object resource: a mesh, or components naming other
// objects.
type ReadObject struct {
	ID         int
	Name       string
	Mesh       *Mesh
	Components []int
}

// ReadItem is a build item: the object it places, and its transform.
type ReadItem struct {
	Object    int
	Transform string
}

const (
	coreNamespace = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
	tgNamespace   = "https://tangent-garden.isaacvelando.com/3mf/2026"
	relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`
	// modelRelationships is the model part's own relationships part.
	modelRelationships = "3D/_rels/3dmodel.model.rels"
	// recordFolder holds the records too long to be metadata.
	recordFolder = "Metadata/tangent-garden/"
)

// MaxMetadataText bounds a metadata value as written, entities and all.
// lib3mf's strict reader (2.5) refuses a package whose metadata text
// reaches about 64 KiB: 65,331 bytes when that metadata opens the model,
// 65,499 after a title. Bambu Studio reads either. A longer tg:settings,
// tg:source, tg:assembly or tg:detail is written instead as a part of its
// own, Metadata/tangent-garden/<name>.json, related from the model by the type
// <tg namespace>/<name>, and the model leaves out that metadata (#744).
// 60 KiB leaves the reader's buffer room for the element around the text;
// every shorter value stays metadata, so those packages keep their bytes.
const MaxMetadataText = 60 << 10

// contentTypes lists the content types of a package's parts: always the
// relationships and the model, then a slicer config and the records'
// JSON when the package holds them.
func contentTypes(parts []packagePart) []byte {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n" + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>`)
	for _, ext := range [][2]string{{"config", "application/xml"}, {"json", "application/json"}} {
		for _, p := range parts {
			if strings.HasSuffix(p.name, "."+ext[0]) {
				b.WriteString(`<Default Extension="` + ext[0] + `" ContentType="` + ext[1] + `"/>`)
				break
			}
		}
	}
	b.WriteString(`</Types>`)
	return []byte(b.String())
}

// modelHeader opens a model and writes its metadata: the title, the
// application, then each named record that is not empty, in order. A
// record written longer than MaxMetadataText is returned as a part of its
// own instead, for writePackage to relate from the model.
func modelHeader(model *bytes.Buffer, title string, records ...[2]string) []packagePart {
	model.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	model.WriteString(`<model unit="millimeter" xml:lang="en-US" xmlns="` + coreNamespace + `" xmlns:tg="` + tgNamespace + `">`)
	meta := func(name, value string) {
		model.WriteString(`<metadata name="` + name + `">`)
		model.WriteString(value)
		model.WriteString(`</metadata>`)
	}
	if title != "" {
		meta("Title", escape(title))
	}
	meta("Application", "Tangent Garden")
	var long []packagePart
	for _, r := range records {
		if r[1] == "" {
			continue
		}
		text := escape(r[1])
		if len(text) <= MaxMetadataText {
			meta(r[0], text)
			continue
		}
		long = append(long, packagePart{recordFolder + strings.TrimPrefix(r[0], "tg:") + ".json", []byte(r[1])})
	}
	return long
}

// Write3MF writes a core 3MF package: one mesh object in millimeters, its
// coordinates written in the shortest decimal form that reads back as the
// same float64, so nothing is rounded or snapped, and one build item. The
// zip entries carry a fixed date, so equal input gives equal bytes. A
// package larger than lim.Package is refused.
func Write3MF(w io.Writer, m *Mesh, info PackageInfo, lim Limits) error {
	return Write3MFParts(w, []*Mesh{m}, info, lim)
}

// Write3MFParts writes one object made of parts. A single part is written
// exactly as Write3MF always has. Several are each a mesh object, gathered
// as the components of one object that the build item places: slicers
// import them as parts of one object and union them when slicing, as a
// base and the tubes sunk into it are meant to be (#546).
func Write3MFParts(w io.Writer, parts []*Mesh, info PackageInfo, lim Limits) error {
	ps := make([]modelPart, len(parts))
	for k, m := range parts {
		ps[k] = modelPart{mesh: m, name: info.Title}
		if len(parts) > 1 {
			ps[k].name = "Part " + strconv.Itoa(k+1)
		}
	}
	model, long, err := writeModel(ps, info, lim)
	if err != nil {
		return err
	}
	return writePackage(w, model, long, lim)
}

// modelPart is a mesh object of one model: its name (none when empty) and
// whether it is of type other, which a slicer does not print.
type modelPart struct {
	mesh  *Mesh
	name  string
	other bool
}

// writeModel writes the model of one object made of parts, as
// Write3MFParts describes: a single part is the object itself, and
// several are the components of one more object, which the build item
// places.
func writeModel(parts []modelPart, info PackageInfo, lim Limits) ([]byte, []packagePart, error) {
	var model bytes.Buffer
	long := modelHeader(&model, info.Title, [2]string{"tg:settings", string(info.Settings)}, [2]string{"tg:source", string(info.Source)})
	model.WriteString(`<resources>`)
	num := func(v float64) {
		b := strconv.AppendFloat(model.AvailableBuffer(), v, 'f', -1, 64)
		model.Write(b)
	}
	for k, p := range parts {
		m := p.mesh
		kind := "model"
		if p.other {
			kind = "other"
		}
		model.WriteString(`<object id="` + strconv.Itoa(k+1) + `" type="` + kind + `"`)
		if p.name != "" {
			model.WriteString(` name="` + escape(p.name) + `"`)
		}
		model.WriteString(`><mesh><vertices>`)
		for i := 0; i < len(m.V); i += 3 {
			model.WriteString(`<vertex x="`)
			num(m.V[i])
			model.WriteString(`" y="`)
			num(m.V[i+1])
			model.WriteString(`" z="`)
			num(m.V[i+2])
			model.WriteString(`"/>`)
			if model.Len() > lim.Package {
				return nil, nil, limitError{"package size"}
			}
		}
		model.WriteString(`</vertices><triangles>`)
		for i := 0; i < len(m.T); i += 3 {
			model.WriteString(`<triangle v1="` + strconv.Itoa(int(m.T[i])) + `" v2="` + strconv.Itoa(int(m.T[i+1])) + `" v3="` + strconv.Itoa(int(m.T[i+2])) + `"/>`)
			if model.Len() > lim.Package {
				return nil, nil, limitError{"package size"}
			}
		}
		model.WriteString(`</triangles></mesh></object>`)
	}
	item := 1
	if len(parts) > 1 {
		item = len(parts) + 1
		model.WriteString(`<object id="` + strconv.Itoa(item) + `" type="model"`)
		if info.Title != "" {
			model.WriteString(` name="` + escape(info.Title) + `"`)
		}
		model.WriteString(`><components>`)
		for k := range parts {
			model.WriteString(`<component objectid="` + strconv.Itoa(k+1) + `"/>`)
		}
		model.WriteString(`</components></object>`)
	}
	model.WriteString(`</resources><build><item objectid="` + strconv.Itoa(item) + `" transform="1 0 0 0 1 0 0 0 1 `)
	num(info.Translate[0])
	model.WriteString(" ")
	num(info.Translate[1])
	model.WriteString(` 0"/></build></model>`)
	return model.Bytes(), long, nil
}

// writePackage zips a model with its content types and relationships,
// every entry with a fixed date, refusing a package larger than
// lim.Package. The records too long to be metadata (modelHeader's) follow
// the model, related from it, and then any other parts, such as a
// slicer's config.
func writePackage(w io.Writer, model []byte, long []packagePart, lim Limits, others ...packagePart) error {
	parts := []packagePart{
		{"[Content_Types].xml", contentTypes(append(slices.Clip(long), others...))},
		{"_rels/.rels", []byte(relationships)},
		{"3D/3dmodel.model", model},
	}
	if len(long) > 0 {
		var rels strings.Builder
		rels.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n" + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`)
		for k, p := range long {
			kind := strings.TrimSuffix(strings.TrimPrefix(p.name, recordFolder), ".json")
			rels.WriteString(`<Relationship Target="/` + p.name + `" Id="rel` + strconv.Itoa(k) + `" Type="` + tgNamespace + "/" + kind + `"/>`)
		}
		rels.WriteString(`</Relationships>`)
		parts = append(parts, packagePart{modelRelationships, []byte(rels.String())})
		parts = append(parts, long...)
	}
	return writeParts(w, append(parts, others...), lim)
}

// packagePart is one zip entry of a package.
type packagePart struct {
	name string
	body []byte
}

// writeParts zips a package's entries in order, as writePackage does.
func writeParts(w io.Writer, parts []packagePart, lim Limits) error {
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	when := time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, part := range parts {
		f, err := z.CreateHeader(&zip.FileHeader{Name: part.name, Method: zip.Deflate, Modified: when})
		if err != nil {
			return err
		}
		if _, err := f.Write(part.body); err != nil {
			return err
		}
	}
	if err := z.Close(); err != nil {
		return err
	}
	if out.Len() > lim.Package {
		return limitError{"package size"}
	}
	_, err := w.Write(out.Bytes())
	return err
}

// Object3MF is one object printed on its own: its name, its parts (mesh
// objects the slicer unions, as a foot and the tube standing in it) with
// their names, and the translation its build item places it at.
type Object3MF struct {
	Name      string
	Parts     []*Mesh
	PartNames []string
	Translate [3]float64
}

// Write3MFObjects writes objects that print apart: each a top-level
// build item of its own, with its own translation, so a slicer selects,
// arranges and prints each independently. An object of several parts
// gathers them as components. Metadata carries the title, the settings
// and, as tg:assembly, the consumer's record of where each object goes
// once assembled.
func Write3MFObjects(w io.Writer, objects []Object3MF, info PackageInfo, assembly []byte, lim Limits) error {
	var model bytes.Buffer
	long := modelHeader(&model, info.Title, [2]string{"tg:settings", string(info.Settings)}, [2]string{"tg:assembly", string(assembly)}, [2]string{"tg:detail", string(info.Detail)})
	model.WriteString(`<resources>`)
	num := func(v float64) {
		model.Write(strconv.AppendFloat(model.AvailableBuffer(), v, 'f', -1, 64))
	}
	id := 0
	items := make([]int, len(objects))
	for k, o := range objects {
		first := id + 1
		for j, m := range o.Parts {
			id++
			name := o.Name
			if len(o.Parts) > 1 && j < len(o.PartNames) {
				name += ", " + o.PartNames[j]
			}
			model.WriteString(`<object id="` + strconv.Itoa(id) + `" type="model" name="` + escape(name) + `"><mesh><vertices>`)
			for i := 0; i < len(m.V); i += 3 {
				model.WriteString(`<vertex x="`)
				num(m.V[i])
				model.WriteString(`" y="`)
				num(m.V[i+1])
				model.WriteString(`" z="`)
				num(m.V[i+2])
				model.WriteString(`"/>`)
				if model.Len() > lim.Package {
					return limitError{"package size"}
				}
			}
			model.WriteString(`</vertices><triangles>`)
			for i := 0; i < len(m.T); i += 3 {
				model.WriteString(`<triangle v1="` + strconv.Itoa(int(m.T[i])) + `" v2="` + strconv.Itoa(int(m.T[i+1])) + `" v3="` + strconv.Itoa(int(m.T[i+2])) + `"/>`)
				if model.Len() > lim.Package {
					return limitError{"package size"}
				}
			}
			model.WriteString(`</triangles></mesh></object>`)
		}
		items[k] = id
		if len(o.Parts) > 1 {
			id++
			items[k] = id
			model.WriteString(`<object id="` + strconv.Itoa(id) + `" type="model" name="` + escape(o.Name) + `"><components>`)
			for j := first; j < first+len(o.Parts); j++ {
				model.WriteString(`<component objectid="` + strconv.Itoa(j) + `"/>`)
			}
			model.WriteString(`</components></object>`)
		}
	}
	model.WriteString(`</resources><build>`)
	for k, o := range objects {
		model.WriteString(`<item objectid="` + strconv.Itoa(items[k]) + `" transform="1 0 0 0 1 0 0 0 1 `)
		num(o.Translate[0])
		model.WriteString(" ")
		num(o.Translate[1])
		model.WriteString(" ")
		num(o.Translate[2])
		model.WriteString(`"/>`)
	}
	model.WriteString(`</build></model>`)
	return writePackage(w, model.Bytes(), long, lim)
}

// escape writes text for an attribute or element with the five named
// entities only. Go's encoder writes numeric references such as &#34;,
// valid XML that lib3mf's reader refuses; control characters other than
// tab and newline, which XML 1.0 cannot carry, are dropped.
var escaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&apos;")

func escape(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\t' && r != '\n' || r == 0xFFFE || r == 0xFFFF {
			return -1
		}
		return r
	}, s)
	return escaper.Replace(s)
}

// Read3MF reads back a package Write3MF wrote: its mesh objects as one mesh, unit,
// build transform, title and records, from the model's metadata or from
// the parts the model relates (MaxMetadataText). It is the Go side of the
// round-trip; tests/threemf.ts and lib3mf read packages independently.
func Read3MF(data []byte) (*Mesh, ReadInfo, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, ReadInfo{}, err
	}
	files := map[string]*zip.File{}
	for _, f := range z.File {
		files[f.Name] = f
	}
	read := func(name string) ([]byte, error) {
		f := files[name]
		if f == nil {
			return nil, errors.New("no " + name + " part")
		}
		r, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer r.Close()
		return io.ReadAll(r)
	}
	body, err := read("3D/3dmodel.model")
	if err != nil {
		return nil, ReadInfo{}, err
	}
	var info ReadInfo
	m := &Mesh{}
	var offset int32 // the first vertex of the mesh being read
	var own *Mesh    // the mesh being read, numbered from its own 0
	d := xml.NewDecoder(bytes.NewReader(body))
	var metaName string
	var text strings.Builder
	attr := func(e xml.StartElement, name string) string {
		for _, a := range e.Attr {
			if a.Name.Local == name {
				return a.Value
			}
		}
		return ""
	}
	for {
		tok, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, ReadInfo{}, err
		}
		switch e := tok.(type) {
		case xml.StartElement:
			switch e.Name.Local {
			case "model":
				info.Unit = attr(e, "unit")
			case "object":
				id, _ := strconv.Atoi(attr(e, "id"))
				info.Objects = append(info.Objects, ReadObject{ID: id, Name: attr(e, "name")})
				own = nil
			case "component":
				id, _ := strconv.Atoi(attr(e, "objectid"))
				o := &info.Objects[len(info.Objects)-1]
				o.Components = append(o.Components, id)
			case "mesh":
				offset = int32(len(m.V) / 3)
				info.Parts++
				own = &Mesh{}
				info.Objects[len(info.Objects)-1].Mesh = own
			case "metadata":
				metaName = attr(e, "name")
				text.Reset()
			case "vertex":
				for _, n := range []string{"x", "y", "z"} {
					v, err := strconv.ParseFloat(attr(e, n), 64)
					if err != nil {
						return nil, ReadInfo{}, err
					}
					m.V = append(m.V, v)
					own.V = append(own.V, v)
				}
			case "triangle":
				for _, n := range []string{"v1", "v2", "v3"} {
					v, err := strconv.Atoi(attr(e, n))
					if err != nil {
						return nil, ReadInfo{}, err
					}
					m.T = append(m.T, offset+int32(v))
					own.T = append(own.T, int32(v))
				}
			case "item":
				info.Transform = attr(e, "transform")
				id, _ := strconv.Atoi(attr(e, "objectid"))
				info.Items = append(info.Items, ReadItem{Object: id, Transform: info.Transform})
			}
		case xml.CharData:
			if metaName != "" {
				text.Write(e)
			}
		case xml.EndElement:
			if e.Name.Local == "metadata" {
				switch metaName {
				case "Title":
					info.Title = text.String()
				case "tg:settings":
					info.Settings = text.String()
				case "tg:assembly":
					info.Assembly = text.String()
				case "tg:source":
					info.Source = text.String()
				case "tg:detail":
					info.Detail = text.String()
				}
				metaName = ""
			}
		}
	}
	if err := readRecords(read, &info); err != nil {
		return nil, ReadInfo{}, err
	}
	return m, info, nil
}

// readRecords reads the records written as parts of their own (see
// MaxMetadataText), following the model's relationships of the
// tg namespace's types. A relationship to a missing part is an error.
func readRecords(read func(string) ([]byte, error), info *ReadInfo) error {
	rels, err := read(modelRelationships)
	if err != nil {
		return nil // no relationships: every record is metadata
	}
	var doc struct {
		Relationships []struct {
			Target string `xml:"Target,attr"`
			Type   string `xml:"Type,attr"`
		} `xml:"Relationship"`
	}
	if err := xml.Unmarshal(rels, &doc); err != nil {
		return err
	}
	for _, r := range doc.Relationships {
		field := map[string]*string{
			tgNamespace + "/settings": &info.Settings,
			tgNamespace + "/source":   &info.Source,
			tgNamespace + "/assembly": &info.Assembly,
			tgNamespace + "/detail":   &info.Detail,
		}[r.Type]
		if field == nil {
			continue
		}
		// Write3MF's targets are absolute part names.
		b, err := read(strings.TrimPrefix(r.Target, "/"))
		if err != nil {
			return err
		}
		*field = string(b)
	}
	return nil
}
