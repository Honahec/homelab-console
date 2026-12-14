package cueeditor

import (
	"maps"
	"slices"
	"strconv"
	"strings"

	"cuelang.org/go/cue"
	"cuelang.org/go/cue/ast"
	"cuelang.org/go/cue/parser"
	"cuelang.org/go/cue/scanner"
	"cuelang.org/go/cue/token"
)

const completionMarker = "_homelabConsoleCompletion"

type Completion struct {
	Label string `json:"label"`
	Text  string `json:"text"`
	Field bool   `json:"field,omitempty"`
}

type Completions struct {
	SourceRange
	Items []Completion `json:"items"`
}

func complete(req Request) Completions {
	offset := byteOffset(req.Source, req.Offset)
	from, to, ok := completionToken(req.Source, offset)
	if !ok {
		return Completions{}
	}
	tail := strings.TrimLeft(req.Source[to:], " \t")
	labelContinues := strings.HasPrefix(strings.TrimLeft(strings.TrimLeft(tail, "?!"), " \t"), ":")
	nodes := completionNodes(req.Source, from, to, "")
	if !labelContinues && (len(nodes) == 0 || isEmbedding(nodes[len(nodes)-2])) {
		if label := completionNodes(req.Source, from, to, ": _"); len(label) > 0 {
			nodes = label
		}
	}
	if len(nodes) == 0 {
		return Completions{}
	}

	var selectors []cue.Selector
	for i, node := range nodes[:len(nodes)-1] {
		switch node := node.(type) {
		case *ast.Field:
			if node.Value == nodes[i+1] {
				if name, _, err := ast.LabelName(node.Label); err == nil {
					selectors = append(selectors, cue.Str(name).Optional())
				}
			}
		case *ast.ListLit:
			for index, element := range node.Elts {
				if element == nodes[i+1] {
					selectors = append(selectors, cue.Index(index).Optional())
					break
				}
			}
		}
	}

	items := map[string]Completion{}
	parent := nodes[len(nodes)-2]
	field, isField := parent.(*ast.Field)
	isLabel := isField && field.Label == nodes[len(nodes)-1]
	if isLabel {
		siblings := declarations(nodes[len(nodes)-3])
		for _, value := range schemaValues(req.Files, selectors) {
			fields, err := value.Fields(cue.Optional(true))
			if err != nil {
				continue
			}
			for fields.Next() {
				label := fields.Selector().Unquoted()
				if declared, _ := findField(siblings, label); declared != nil && declared != field {
					continue
				}
				text := fields.Selector().String()
				text = strings.TrimRight(text, "?!")
				if !labelContinues {
					text += ": "
				}
				items[label] = Completion{Label: label, Text: text, Field: true}
			}
		}
	} else {
		for _, value := range schemaValues(req.Files, selectors) {
			for _, option := range literalCompletions(value) {
				items[option] = Completion{Label: option, Text: option}
			}
		}
	}
	result := Completions{SourceRange: SourceRange{utf16Offset(req.Source, from), utf16Offset(req.Source, to)}}
	for _, label := range slices.Sorted(maps.Keys(items)) {
		result.Items = append(result.Items, items[label])
	}
	return result
}

func isEmbedding(node ast.Node) bool {
	_, ok := node.(*ast.EmbedDecl)
	return ok
}

func declarations(node ast.Node) []ast.Decl {
	switch node := node.(type) {
	case *ast.File:
		return node.Decls
	case *ast.StructLit:
		return node.Elts
	}
	return nil
}

func completionNodes(source string, from, to int, suffix string) []ast.Node {
	file, _ := parser.ParseFile("", source[:from]+completionMarker+suffix+source[to:])
	var nodes, found []ast.Node
	ast.Walk(file, func(node ast.Node) bool {
		if found != nil {
			return false
		}
		nodes = append(nodes, node)
		if id, ok := node.(*ast.Ident); ok && id.Name == completionMarker && id.Pos().Offset() == from {
			found = slices.Clone(nodes)
		}
		return true
	}, func(ast.Node) {
		nodes = nodes[:len(nodes)-1]
	})
	return found
}

var previousSchema struct {
	files map[string]string
	host  cue.Value
}

func schemaValues(files map[string]string, path []cue.Selector) []cue.Value {
	if len(path) < 2 || path[0].Unquoted() != "hosts" {
		return nil
	}
	if !maps.Equal(files, previousSchema.files) {
		pkg := buildPackage(files)
		previousSchema.files = files
		previousSchema.host = pkg.LookupPath(cue.MakePath(cue.Def("Host")))
	}
	values := alternatives(previousSchema.host)
	for _, selector := range path[2:] {
		var next []cue.Value
		for _, parent := range values {
			child := parent.LookupPath(cue.MakePath(selector))
			if !child.Exists() && selector.LabelType() == cue.IndexLabel {
				child = parent.LookupPath(cue.MakePath(cue.AnyIndex))
			}
			next = append(next, alternatives(child)...)
		}
		values = next
	}
	return values
}

func alternatives(value cue.Value) []cue.Value {
	if !value.Exists() || value.Err() != nil {
		return nil
	}
	if op, parts := value.Eval().Expr(); op == cue.OrOp {
		return parts
	}
	return []cue.Value{value}
}

func literalCompletions(value cue.Value) []string {
	if value.IsConcrete() {
		if text, err := value.String(); err == nil {
			return []string{strconv.Quote(text)}
		}
		if data, err := value.MarshalJSON(); err == nil && value.IncompleteKind().IsAnyOf(cue.NumberKind|cue.BoolKind|cue.NullKind) {
			return []string{string(data)}
		}
	}
	if value.IncompleteKind() == cue.BoolKind {
		return []string{"false", "true"}
	}
	if fallback, ok := value.Default(); ok && fallback.IsConcrete() {
		return literalCompletions(fallback)
	}
	return nil
}

func completionToken(source string, offset int) (from, to int, ok bool) {
	var input scanner.Scanner
	file := token.NewFile("", -1, len(source))
	input.Init(file, []byte(source), nil, scanner.ScanComments|scanner.DontInsertCommas)
	var interpolation []int
	for {
		pos, kind, literal := input.Scan()
		start, end := pos.Offset(), input.Offset()
		if kind == token.EOF || start > offset {
			return offset, offset, true
		}
		if start <= offset && offset <= end {
			switch kind {
			case token.IDENT:
				return start, end, true
			case token.STRING:
				if start < offset && strings.HasPrefix(literal, "\"") && !strings.HasPrefix(literal, "\"\"\"") &&
					(offset < end || !strings.HasSuffix(literal[1:], "\"")) {
					return start, end, true
				}
				return 0, 0, false
			case token.COMMENT, token.ATTRIBUTE, token.INTERPOLATION:
				return 0, 0, false
			}
		}
		switch kind {
		case token.INTERPOLATION:
			interpolation = append(interpolation, 1)
		case token.LPAREN:
			if len(interpolation) > 0 {
				interpolation[len(interpolation)-1]++
			}
		case token.RPAREN:
			if len(interpolation) == 0 {
				continue
			}
			top := len(interpolation) - 1
			interpolation[top]--
			if interpolation[top] == 0 {
				interpolation = interpolation[:top]
				part := input.ResumeInterpolation()
				if offset >= end && offset < input.Offset() {
					return 0, 0, false
				}
				if strings.HasSuffix(part, "(") {
					interpolation = append(interpolation, 1)
				}
			}
		}
	}
}
