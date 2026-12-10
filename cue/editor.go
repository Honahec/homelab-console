package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"maps"
	"slices"
	"testing/fstest"

	"cuelang.org/go/cue"
	"cuelang.org/go/cue/ast"
	"cuelang.org/go/cue/cuecontext"
	"cuelang.org/go/cue/errors"
	"cuelang.org/go/cue/format"
	"cuelang.org/go/cue/load"
	"cuelang.org/go/cue/parser"
	"golang.org/x/crypto/ssh"
)

type request struct {
	Original string                     `json:"original"`
	Paths    [][]string                 `json:"paths"`
	Action   string                     `json:"action"`
	Files    map[string]string          `json:"files"`
	Source   string                     `json:"source"`
	Filename string                     `json:"filename"`
	Offset   int                        `json:"offset"`
	Range    *sourceRange               `json:"range"`
	Path     []string                   `json:"path"`
	Values   map[string]json.RawMessage `json:"values"`
	Remove   []string                   `json:"remove"`
}

func run(req request) (any, error) {
	switch req.Action {
	case "new-key":
		_, privateKey, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, err
		}
		block, err := ssh.MarshalPrivateKey(privateKey, "homelab-console")
		if err != nil {
			return nil, err
		}
		return string(pem.EncodeToMemory(block)), nil
	case "inspect":
		pkg := buildPackage(req.Files)
		if err := pkg.Validate(); err != nil {
			return nil, fmt.Errorf("evaluate package: %s", errors.Details(err, nil))
		}
		data, err := pkg.LookupPath(cue.ParsePath("hosts")).MarshalJSON()
		if err != nil {
			return nil, fmt.Errorf("evaluate hosts: %s", errors.Details(err, nil))
		}
		return json.RawMessage(data), nil
	case "format":
		source, err := format.Source([]byte(req.Source))
		return string(source), err
	case "service-range":
		return serviceRange(req.Source, req.Path)
	case "format-service":
		return formatService(req.Original, req.Source, req.Path)
	case "diagnostics":
		return diagnostics(req), nil
	case "complete":
		return complete(req), nil
	case "restore":
		return restoreFields(req)
	case "edit":
		return editFields(req)
	default:
		return nil, fmt.Errorf("unknown editor action %q", req.Action)
	}
}

func buildPackage(sources map[string]string) cue.Value {
	files := fstest.MapFS{}
	for name, source := range sources {
		files[name] = &fstest.MapFile{Data: []byte(source)}
	}
	instances := load.Instances([]string{"./config"}, &load.Config{FS: files, SkipImports: true})
	return cuecontext.New().BuildInstance(instances[0])
}

func editFields(req request) (string, error) {
	file, err := parser.ParseFile("host.cue", req.Source, parser.ParseComments)
	if err != nil {
		return "", err
	}
	decls := file.Decls
	var parent *ast.StructLit
	for i, label := range req.Path {
		field, err := findField(decls, label)
		if err != nil {
			return "", err
		}
		if field == nil {
			optionalServiceBlock := i == len(req.Path)-1 && (label == "compose" || label == "initialEnv")
			volumeMap := i >= 2 && req.Path[0] == "hosts" &&
				slices.Equal(req.Path[2:], []string{"topLevel", "volumes"})
			if parent == nil || (!optionalServiceBlock && !volumeMap) {
				return "", fmt.Errorf("field %q is not declared in the file", label)
			}
			if len(req.Values) == 0 {
				return req.Source, nil
			}
			field = &ast.Field{Label: ast.NewIdent(label), Value: &ast.StructLit{}}
			parent.Elts = append(parent.Elts, field)
		}
		structure, ok := field.Value.(*ast.StructLit)
		if !ok {
			return "", fmt.Errorf("field %q contains an expression", label)
		}
		decls = structure.Elts
		parent = structure
	}
	if len(req.Remove) != 0 {
		decls = slices.DeleteFunc(decls, func(decl ast.Decl) bool {
			field, ok := decl.(*ast.Field)
			if !ok {
				return false
			}
			label, _, err := ast.LabelName(field.Label)
			return err == nil && slices.Contains(req.Remove, label)
		})
	}
	for _, label := range slices.Sorted(maps.Keys(req.Values)) {
		raw := req.Values[label]
		field, err := findField(decls, label)
		if err != nil {
			return "", err
		}
		expr, err := parser.ParseExpr("", []byte(raw))
		if err != nil {
			return "", err
		}
		normalizeLabels(expr, isResourceMap(label))
		if field == nil {
			isResource := len(req.Path) > 0 && isResourceMap(req.Path[len(req.Path)-1])
			decls = append(decls, &ast.Field{Label: fieldLabel(label, isResource), Value: expr})
			continue
		}
		ast.SetComments(expr, ast.Comments(field.Value))
		field.Value = expr
	}
	if parent == nil {
		file.Decls = decls
	} else {
		parent.Elts = decls
	}
	source, err := format.Node(file)
	return string(source), err
}

func findField(decls []ast.Decl, label string) (*ast.Field, error) {
	var match *ast.Field
	for _, decl := range decls {
		field, ok := decl.(*ast.Field)
		if !ok {
			continue
		}
		name, _, err := ast.LabelName(field.Label)
		if err == nil && name == label {
			if match != nil {
				return nil, fmt.Errorf("field %q has multiple declarations", label)
			}
			match = field
		}
	}
	return match, nil
}

func isResourceMap(label string) bool {
	switch label {
	case "hosts", "services", "sites", "volumes", "networks", "extraImages", "depends_on", "initialEnv", "env", "environment", "hostEnv":
		return true
	}
	return false
}

func fieldLabel(name string, isResource bool) ast.Label {
	if !isResource && ast.IsValidIdent(name) {
		return ast.NewIdent(name)
	}
	return ast.NewString(name)
}

func normalizeLabels(expr ast.Expr, resourceMap bool) {
	switch value := expr.(type) {
	case *ast.StructLit:
		for _, decl := range value.Elts {
			field, ok := decl.(*ast.Field)
			if !ok {
				continue
			}
			name, _, err := ast.LabelName(field.Label)
			if err != nil {
				continue
			}
			field.Label = fieldLabel(name, resourceMap)
			normalizeLabels(field.Value, !resourceMap && isResourceMap(name))
		}
	case *ast.ListLit:
		for _, member := range value.Elts {
			normalizeLabels(member, false)
		}
	}
}
