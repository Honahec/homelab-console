package cueeditor

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing/fstest"

	"cuelang.org/go/cue"
	"cuelang.org/go/cue/ast"
	"cuelang.org/go/cue/cuecontext"
	"cuelang.org/go/cue/errors"
	"cuelang.org/go/cue/format"
	"cuelang.org/go/cue/load"
	"cuelang.org/go/cue/parser"
	"cuelang.org/go/encoding/jsonschema"
	"golang.org/x/crypto/ssh"
)

type Request struct {
	Original string                     `json:"original"`
	Paths    [][]string                 `json:"paths"`
	Action   string                     `json:"action"`
	Files    map[string]string          `json:"files"`
	Source   string                     `json:"source"`
	Filename string                     `json:"filename"`
	Offset   int                        `json:"offset"`
	Range    *SourceRange               `json:"range"`
	Path     []string                   `json:"path"`
	Values   map[string]json.RawMessage `json:"values"`
	Remove   []string                   `json:"remove"`
}

// FileDiagnostic describes a CUE validation error with human- and agent-friendly location fields.
type FileDiagnostic struct {
	File    string `json:"file,omitempty"`
	Line    int    `json:"line,omitempty"`
	Column  int    `json:"column,omitempty"`
	Offset  int    `json:"offset,omitempty"`
	Message string `json:"message"`
}

func Run(req Request) (any, error) {
	switch req.Action {
	case "new-key":
		return NewDeployKey()
	case "inspect":
		return Inspect(req.Files)
	case "format":
		return Format(req.Source)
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

func NewDeployKey() (string, error) {
	_, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return "", err
	}
	block, err := ssh.MarshalPrivateKey(privateKey, "homelab-console")
	if err != nil {
		return "", err
	}
	return string(pem.EncodeToMemory(block)), nil
}

func Inspect(files map[string]string) (json.RawMessage, error) {
	pkg := buildPackage(files)
	if err := pkg.Validate(); err != nil {
		return nil, fmt.Errorf("evaluate package: %s", errors.Details(err, nil))
	}
	data, err := pkg.LookupPath(cue.ParsePath("hosts")).MarshalJSON()
	if err != nil {
		return nil, fmt.Errorf("evaluate hosts: %s", errors.Details(err, nil))
	}
	return json.RawMessage(data), nil
}

func Format(source string) (string, error) {
	formatted, err := format.Source([]byte(source))
	return string(formatted), err
}

func Edit(source string, path []string, values map[string]json.RawMessage, remove []string) (string, error) {
	return editFields(Request{Source: source, Path: path, Values: values, Remove: remove})
}

func Validate(files map[string]string) []FileDiagnostic {
	pkg := buildPackage(files)
	err := pkg.Validate()
	if err == nil {
		_, err = pkg.LookupPath(cue.ParsePath("hosts")).MarshalJSON()
	}
	if err == nil {
		return nil
	}
	var out []FileDiagnostic
	for _, item := range errors.Errors(err) {
		positions := errors.Positions(item)
		if len(positions) == 0 {
			out = append(out, FileDiagnostic{Message: item.Error()})
			continue
		}
		pos := positions[0]
		for _, candidate := range positions {
			if strings.HasPrefix(strings.TrimPrefix(candidate.Filename(), "/"), "config/") {
				pos = candidate
				break
			}
		}
		out = append(out, FileDiagnostic{
			File:    strings.TrimPrefix(pos.Filename(), "/"),
			Line:    pos.Line(),
			Column:  pos.Column(),
			Offset:  pos.Offset(),
			Message: item.Error(),
		})
	}
	slices.SortStableFunc(out, func(a, b FileDiagnostic) int {
		aConfig := strings.HasPrefix(a.File, "config/")
		bConfig := strings.HasPrefix(b.File, "config/")
		if aConfig != bConfig {
			if aConfig {
				return -1
			}
			return 1
		}
		return 0
	})
	return out
}

func HostSchema(files map[string]string) (json.RawMessage, error) {
	pkg := buildPackage(files)
	if err := pkg.Err(); err != nil {
		return nil, fmt.Errorf("load package: %s", errors.Details(err, nil))
	}
	hostDef := pkg.LookupPath(cue.MakePath(cue.Def("Host")))
	if err := hostDef.Err(); err != nil {
		return nil, fmt.Errorf("lookup #Host: %s", errors.Details(err, nil))
	}
	expr, err := jsonschema.Generate(hostDef, &jsonschema.GenerateConfig{})
	if err != nil {
		return nil, fmt.Errorf("generate json schema: %w", err)
	}
	data, err := pkg.Context().BuildExpr(expr).MarshalJSON()
	if err != nil {
		return nil, fmt.Errorf("encode json schema: %w", err)
	}
	return json.RawMessage(data), nil
}

func buildPackage(sources map[string]string) cue.Value {
	files := fstest.MapFS{}
	for name, source := range sources {
		files[name] = &fstest.MapFile{Data: []byte(source)}
	}
	instances := load.Instances([]string{"./config"}, &load.Config{FS: files, SkipImports: true})
	return cuecontext.New().BuildInstance(instances[0])
}

func editFields(req Request) (string, error) {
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
