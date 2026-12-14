//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"homelab/console/editor/cueeditor"
)

func main() {
	js.Global().Set("homelabCue", js.FuncOf(func(_ js.Value, args []js.Value) any {
		var req cueeditor.Request
		if err := json.Unmarshal([]byte(args[0].String()), &req); err != nil {
			return encode(nil, err)
		}
		value, err := cueeditor.Run(req)
		return encode(value, err)
	}))
	select {}
}

func encode(value any, err error) string {
	response := map[string]any{"value": value}
	if err != nil {
		response = map[string]any{"error": err.Error()}
	}
	body, err := json.Marshal(response)
	if err != nil {
		return "{\"error\":\"Could not encode editor result\"}"
	}
	return string(body)
}
