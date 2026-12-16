package physical

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// buildFour builds one corpus case: its report's verdict, required checks
// that did not pass, and the package.
func buildFour(c FourCase) (validated bool, failed []string, pkg []byte, summary string, err error) {
	var checks []CheckItem
	if c.Kind == "section" {
		s, e := BuildSectionSolid(*c.Section, DefaultSectionLimits)
		if e != nil {
			return false, nil, nil, "", e
		}
		validated, checks, pkg = s.Validated, s.Checks, s.Package
		summary = fmt.Sprintf("%d vertices, %d facets, rests on facet %d (%.0f%% overhang); %d triangles; %.1f × %.1f × %.1f mm; least width %.1f mm; %.1f ms",
			s.Section.Vertices, s.Section.Facets, s.Orientation.Facet+1, 100*s.Orientation.Share, len(s.Solid.T)/3, s.Dimensions[0], s.Dimensions[1], s.Dimensions[2], s.Width.Min, s.Stats.Milliseconds)
	} else {
		s, e := BuildPathSolid(*c.Path, DefaultPathLimits)
		if e != nil {
			return false, nil, nil, "", e
		}
		validated, checks, pkg = s.Validated, s.Checks, s.Package
		f := s.Framework
		summary = fmt.Sprintf("%d members, %d source joints, %d manufactured, %d crossings left, %d coincidences; least angle %.1f°; %d pieces; %d triangles, grid %.2f mm; %.0f ms",
			len(s.Members), len(f.Joints), len(f.Manufactured), len(f.Crossings), len(f.Coincidences), f.Junction.Angle*180/3.141592653589793, len(s.Components), len(s.Solid.T)/3, s.Grid, s.Stats.Milliseconds)
	}
	for _, ci := range checks {
		if ci.Required && ci.Status != StatusPass {
			failed = append(failed, ci.ID+": "+ci.Detail)
		}
	}
	return validated, failed, pkg, summary, nil
}

// Every corpus case builds (or is refused) as it declares.
func TestFourCorpusAsDeclared(t *testing.T) {
	nativeOnly(t)
	if testing.Short() {
		t.Skip("the corpus takes a while")
	}
	names := map[string]bool{}
	for _, c := range FourCorpus() {
		if names[c.Name] {
			t.Fatalf("%s twice", c.Name)
		}
		names[c.Name] = true
		if (c.Kind == "section") != (c.Section != nil) || (c.Kind == "framework") != (c.Path != nil) {
			t.Fatalf("%s: kind %s", c.Name, c.Kind)
		}
		validated, failed, _, _, err := buildFour(c)
		if c.Refused {
			var fe *FieldError
			if err == nil || !errors.As(err, &fe) && !errors.Is(err, ErrLimit) {
				t.Errorf("%s: %v, want a refusal", c.Name, err)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", c.Name, err)
			continue
		}
		if validated != c.Validated {
			t.Errorf("%s: validated %v, want %v (%s)", c.Name, validated, c.Validated, strings.Join(failed, "; "))
		}
	}
}

// TestFourReport prints the 4D corpus and, with FOUR_REPORT_DIR, writes
// each package there for independent readback and slicing. Run it with
// FOUR_REPORT=1 go test ./physical -run FourReport -v.
func TestFourReport(t *testing.T) {
	if os.Getenv("FOUR_REPORT") == "" {
		t.Skip("set FOUR_REPORT=1 to print the 4D corpus")
	}
	dir := os.Getenv("FOUR_REPORT_DIR")
	fmt.Println("| Case | Kind | Validated | Summary | Failed or refused |")
	fmt.Println("|---|---|---|---|---|")
	for _, c := range FourCorpus() {
		validated, failed, pkg, summary, err := buildFour(c)
		if err != nil {
			fmt.Printf("| %s | %s | refused | | %v |\n", c.Name, c.Kind, err)
			continue
		}
		fmt.Printf("| %s | %s | %v | %s | %s |\n", c.Name, c.Kind, validated, summary, strings.Join(failed, "; "))
		if dir != "" {
			if err := os.WriteFile(filepath.Join(dir, c.Name+".3mf"), pkg, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}
