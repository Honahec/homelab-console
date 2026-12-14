package cueeditor

import (
	"bytes"
	"fmt"
	"slices"

	"cuelang.org/go/cue/ast"
	"cuelang.org/go/cue/format"
	"cuelang.org/go/cue/parser"
)

// Copy the declarations, including expressions and comments, from the checked-in
// host file. Copying evaluated JSON would turn inherited defaults into overrides.
func restoreFields(req Request) (string, error) {
	current, err := parser.ParseFile("draft.cue", req.Source, parser.ParseComments)
	if err != nil {
		return "", err
	}
	base, err := parser.ParseFile("base.cue", req.Original, parser.ParseComments)
	if err != nil {
		return "", err
	}
	before, err := format.Node(current)
	if err != nil {
		return "", err
	}
	for _, path := range req.Paths {
		if len(path) == 0 {
			return "", fmt.Errorf("empty restore path")
		}
		if err := restorePath(&current.Decls, base.Decls, path); err != nil {
			return "", err
		}
	}
	updated, err := format.Node(current)
	if err != nil {
		return "", err
	}
	if bytes.Equal(before, updated) {
		return req.Source, nil
	}
	original, err := format.Node(base)
	if err != nil {
		return "", err
	}
	if bytes.Equal(original, updated) {
		return req.Original, nil
	}
	return string(updated), nil
}

func restorePath(dst *[]ast.Decl, src []ast.Decl, path []string) error {
	name := path[0]
	from, err := findField(src, name)
	if err != nil {
		return err
	}
	to, err := findField(*dst, name)
	if err != nil {
		return err
	}
	if from == nil && to == nil {
		return nil
	}

	var replacement *ast.Field
	if len(path) == 1 {
		replacement = from
	} else {
		var base []ast.Decl
		if from != nil {
			obj, ok := from.Value.(*ast.StructLit)
			if !ok {
				// Other tabs may have changed while this inherited block stayed intact.
				if to != nil {
					left, err := format.Node(from.Value)
					if err != nil {
						return err
					}
					right, err := format.Node(to.Value)
					if err != nil {
						return err
					}
					if bytes.Equal(left, right) {
						return nil
					}
				}
				return fmt.Errorf("field %q contains an expression", name)
			}
			base = obj.Elts
		}
		var obj *ast.StructLit
		if to != nil {
			var ok bool
			obj, ok = to.Value.(*ast.StructLit)
			if !ok {
				return fmt.Errorf("field %q contains an expression", name)
			}
		} else {
			obj = &ast.StructLit{}
		}
		if err := restorePath(&obj.Elts, base, path[1:]); err != nil {
			return err
		}
		if to != nil && (from != nil || len(obj.Elts) > 0) {
			return nil
		}
		if to == nil && len(obj.Elts) > 0 {
			replacement = &ast.Field{Label: from.Label, Value: obj}
		}
	}

	if to != nil {
		i := slices.Index(*dst, ast.Decl(to))
		if replacement == nil {
			*dst = slices.Delete(*dst, i, i+1)
		} else {
			(*dst)[i] = replacement
		}
	} else if replacement != nil {
		// Restore a removed declaration at its original position where possible.
		pos := len(*dst)
		for _, d := range src[slices.Index(src, ast.Decl(from))+1:] {
			next, ok := d.(*ast.Field)
			if !ok {
				continue
			}
			label, _, err := ast.LabelName(next.Label)
			if err != nil {
				continue
			}
			sibling, err := findField(*dst, label)
			if err != nil {
				return err
			}
			if sibling != nil {
				pos = slices.Index(*dst, ast.Decl(sibling))
				break
			}
		}
		*dst = slices.Insert(*dst, pos, ast.Decl(replacement))
	}
	return nil
}
