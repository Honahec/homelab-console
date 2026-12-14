package cueeditor

import (
	"fmt"
	"strings"
	"unicode/utf16"

	"cuelang.org/go/cue"
	"cuelang.org/go/cue/ast"
	"cuelang.org/go/cue/errors"
	"cuelang.org/go/cue/format"
	"cuelang.org/go/cue/parser"
)

type SourceRange struct {
	From int `json:"from"`
	To   int `json:"to"`
}

func serviceRange(source string, path []string) (*SourceRange, error) {
	expr, err := serviceExpr(source, path)
	if expr == nil {
		return nil, err
	}
	return &SourceRange{utf16Offset(source, expr.Pos().Offset()), utf16Offset(source, expr.End().Offset())}, nil
}

func serviceExpr(source string, path []string) (ast.Expr, error) {
	file, err := parser.ParseFile("", source)
	if err != nil {
		return nil, err
	}
	decls := file.Decls
	for i, label := range path {
		field, err := findField(decls, label)
		if err != nil || field == nil {
			return nil, nil
		}
		if i == len(path)-1 {
			return field.Value, nil
		}
		object, ok := field.Value.(*ast.StructLit)
		if !ok {
			return nil, nil
		}
		decls = object.Elts
	}
	return nil, nil
}

func formatService(base, value string, path []string) (string, error) {
	// A service edit replaces one expression. Parse it alone before embedding
	// it so edits cannot introduce declarations outside the selected service.
	input, err := parser.ParseExpr("", value)
	if err != nil {
		return "", err
	}
	expr, err := serviceExpr(base, path)
	if err != nil {
		return "", err
	}
	if expr == nil {
		return "", fmt.Errorf("service declaration is unavailable")
	}
	from, to := expr.Pos().Offset(), expr.End().Offset()
	formatted, err := format.Source([]byte(base[:from] + value + base[to:]))
	if err != nil {
		return "", err
	}
	updated, err := serviceExpr(string(formatted), path)
	if err != nil {
		return "", err
	}
	if updated == nil {
		return "", fmt.Errorf("service declaration is unavailable")
	}
	// Comment lines outside the expression are not included in its AST range.
	leading, trailing := value[:input.Pos().Offset()], value[input.End().Offset():]
	if strings.TrimSpace(leading) == "" {
		leading = ""
	}
	if strings.TrimSpace(trailing) == "" {
		trailing = ""
	}
	replacement := leading + string(formatted[updated.Pos().Offset():updated.End().Offset()]) + trailing
	return base[:from] + replacement + base[to:], nil
}

func utf16Offset(source string, offset int) int {
	units := 0
	for _, char := range source[:offset] {
		units += utf16.RuneLen(char)
	}
	return units
}

func byteOffset(source string, units int) int {
	for offset, char := range source {
		if units <= 0 {
			return offset
		}
		units -= utf16.RuneLen(char)
	}
	return len(source)
}

type Diagnostic struct {
	Offset  int    `json:"offset"`
	Message string `json:"message"`
}

func diagnostics(req Request) []Diagnostic {
	pkg := buildPackage(req.Files)
	err := pkg.Validate()
	if err == nil {
		_, err = pkg.LookupPath(cue.ParsePath("hosts")).MarshalJSON()
	}
	source := req.Files[req.Filename]
	if req.Range == nil {
		return positionedDiagnostics(req.Filename, source, err, SourceRange{To: utf16Offset(source, len(source))})
	}
	result := positionedDiagnostics(req.Filename, source, err, *req.Range)
	if err == nil || len(result) != 0 {
		return result
	}
	// A missing delimiter can make the package parser report the error after
	// the service. Parse its expression alone to locate that error in the tab.
	value := source[byteOffset(source, req.Range.From):byteOffset(source, req.Range.To)]
	_, syntaxErr := parser.ParseExpr(req.Filename, value)
	result = positionedDiagnostics(req.Filename, value, syntaxErr, SourceRange{To: req.Range.To - req.Range.From})
	for i := range result {
		result[i].Offset += req.Range.From
	}
	return result
}

func positionedDiagnostics(filename, source string, err error, limit SourceRange) []Diagnostic {
	var result []Diagnostic
	for _, item := range errors.Errors(err) {
		for _, pos := range errors.Positions(item) {
			name := strings.TrimPrefix(pos.Filename(), "/")
			if name != filename || pos.Offset() < 0 || pos.Offset() > len(source) {
				continue
			}
			offset := utf16Offset(source, pos.Offset())
			if offset >= limit.From && offset <= limit.To {
				result = append(result, Diagnostic{offset, item.Error()})
				break
			}
		}
	}
	return result
}
