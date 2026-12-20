package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
)

// readRecord reads the reviewed record strictly: one object with the keys
// exempt and, optionally, joined, every key once, and no null, empty name
// or empty list. Go's decoder keeps the last of two equal keys, takes null
// for nothing and stops after the first value, any of which could drop a
// reviewed block and change which targets run under race without a word.
func readRecord(file string) (record, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return record{}, err
	}
	rec, err := parseRecord(data)
	if err != nil {
		return record{}, fmt.Errorf("%s: %v", file, err)
	}
	return rec, nil
}

func parseRecord(data []byte) (record, error) {
	rec := record{Exempt: map[string][]string{}, Joined: map[string]map[string]string{}}
	dec := json.NewDecoder(bytes.NewReader(data))
	found := false
	err := object(dec, "the record", func(key string) error {
		switch key {
		case "exempt":
			found = true
			return object(dec, "exempt", func(pkg string) error {
				names, err := list(dec, "exempt "+pkg)
				rec.Exempt[pkg] = names
				return err
			})
		case "joined":
			return object(dec, "joined", func(pkg string) error {
				rec.Joined[pkg] = map[string]string{}
				return object(dec, "joined "+pkg, func(site string) error {
					hash, err := text(dec, "joined "+pkg+" "+site)
					rec.Joined[pkg][site] = hash
					return err
				})
			})
		}
		return fmt.Errorf("unknown key %q", key)
	})
	if err != nil {
		return rec, err
	}
	if !found {
		return rec, errors.New(`no "exempt" key: an empty record is {"exempt": {}, "joined": {}}`)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return rec, errors.New("more follows the record")
	}
	return rec, nil
}

// object reads a JSON object, giving each key to value, which reads its
// value; a key that comes twice is an error.
func object(dec *json.Decoder, what string, value func(key string) error) error {
	if err := open(dec, what, '{', "an object"); err != nil {
		return err
	}
	seen := map[string]bool{}
	for dec.More() {
		key, err := text(dec, "a key of "+what)
		if err != nil {
			return err
		}
		if seen[key] {
			return fmt.Errorf("%s names %q twice", what, key)
		}
		seen[key] = true
		if err := value(key); err != nil {
			return err
		}
	}
	_, err := dec.Token()
	return err
}

func list(dec *json.Decoder, what string) ([]string, error) {
	if err := open(dec, what, '[', "a list"); err != nil {
		return nil, err
	}
	var out []string
	for dec.More() {
		s, err := text(dec, "a name in "+what)
		if err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s is empty: leave the package out", what)
	}
	_, err := dec.Token()
	return out, err
}

func open(dec *json.Decoder, what string, delim json.Delim, kind string) error {
	tok, err := dec.Token()
	if err != nil {
		return fmt.Errorf("%s: %v", what, err)
	}
	if tok != delim {
		return fmt.Errorf("%s is not %s", what, kind)
	}
	return nil
}

func text(dec *json.Decoder, what string) (string, error) {
	tok, err := dec.Token()
	if err != nil {
		return "", fmt.Errorf("%s: %v", what, err)
	}
	s, ok := tok.(string)
	if !ok || s == "" {
		return "", fmt.Errorf("%s is not a name", what)
	}
	return s, nil
}
