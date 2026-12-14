package output

import (
	"encoding/json"
	"fmt"
	"strings"
)

// SelectFields projects a value down to requested dot-separated paths.
// Works on objects and slices of objects.
func SelectFields(value any, fields []string) (any, error) {
	cleaned := make([]string, 0, len(fields))
	for _, raw := range fields {
		for _, part := range strings.Split(raw, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				cleaned = append(cleaned, trimmed)
			}
		}
	}
	if len(cleaned) == 0 {
		return value, nil
	}
	rawJSON, err := json.Marshal(value)
	if err != nil {
		return nil, fmt.Errorf("encode value for field selection: %w", err)
	}
	var generic any
	if err := json.Unmarshal(rawJSON, &generic); err != nil {
		return nil, err
	}
	return projectNode(generic, cleaned), nil
}

func projectNode(node any, paths []string) any {
	switch typed := node.(type) {
	case []any:
		out := make([]any, 0, len(typed))
		for _, item := range typed {
			out = append(out, projectNode(item, paths))
		}
		return out
	case map[string]any:
		result := map[string]any{}
		for _, path := range paths {
			segments := strings.Split(path, ".")
			if val, ok := lookupPath(typed, segments); ok {
				assignPath(result, segments, val)
			}
		}
		return result
	default:
		return node
	}
}

func lookupPath(m map[string]any, segments []string) (any, bool) {
	if len(segments) == 0 {
		return nil, false
	}
	val, ok := m[segments[0]]
	if !ok {
		return nil, false
	}
	if len(segments) == 1 {
		return val, true
	}
	child, ok := val.(map[string]any)
	if !ok {
		return nil, false
	}
	return lookupPath(child, segments[1:])
}

func assignPath(dst map[string]any, segments []string, val any) {
	if len(segments) == 1 {
		dst[segments[0]] = val
		return
	}
	child, ok := dst[segments[0]].(map[string]any)
	if !ok {
		child = map[string]any{}
		dst[segments[0]] = child
	}
	assignPath(child, segments[1:], val)
}
