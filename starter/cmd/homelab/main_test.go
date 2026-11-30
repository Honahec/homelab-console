package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWriteCaddyTrustedPrivateProxies(t *testing.T) {
	path := filepath.Join(t.TempDir(), "Caddyfile")
	config := caddyConfig{
		Email:               "admin@example.com",
		TrustPrivateProxies: true,
		AccessLog:           true,
		ProxySites: map[string]endpoint{
			"api.example.com": {Service: "api", Port: 3000},
		},
		RouteSites: map[string]routeSite{},
	}

	if err := writeCaddy(path, config); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	generated := string(content)
	for _, expected := range []string{
		"trusted_proxies static private_ranges",
		"trusted_proxies_strict",
		"client_ip_headers CF-Connecting-IP X-Forwarded-For",
	} {
		if !strings.Contains(generated, expected) {
			t.Errorf("generated Caddyfile missing %q:\n%s", expected, generated)
		}
	}
	for _, expected := range []string{
		"output file /data/access/api.example.com.json",
		"roll_size 10MiB",
		"request>headers>Cookie delete",
		"request>headers>X-Csrf-Token delete",
		"request>headers>Authorization delete",
		"resp_headers>Set-Cookie delete",
	} {
		if !strings.Contains(generated, expected) {
			t.Errorf("generated access log missing %q:\n%s", expected, generated)
		}
	}
}

func TestWriteCaddyDoesNotTrustProxiesByDefault(t *testing.T) {
	path := filepath.Join(t.TempDir(), "Caddyfile")
	config := caddyConfig{
		Email:      "admin@example.com",
		ProxySites: map[string]endpoint{},
		RouteSites: map[string]routeSite{},
	}

	if err := writeCaddy(path, config); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(content), "trusted_proxies") {
		t.Fatalf("generated Caddyfile unexpectedly trusts proxies:\n%s", content)
	}
}

func TestWriteCaddyAccessLogsForSites(t *testing.T) {
	for _, enabled := range []bool{false, true} {
		path := filepath.Join(t.TempDir(), "Caddyfile")
		config := caddyConfig{
			Email: "admin@example.com", AccessLog: enabled,
			StaticSites: map[string]string{"static.example.com": "Site is online"},
			ProxySites:  map[string]endpoint{"proxy.example.com": {Service: "app", Port: 3000}},
			RouteSites:  map[string]routeSite{"route.example.com": {Routes: []route{{Path: "/download/*", Upstream: endpoint{Service: "app", Port: 3000}}}, FallbackStatus: 404}},
		}
		if err := writeCaddy(path, config); err != nil {
			t.Fatal(err)
		}
		content, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		generated := string(content)
		if !strings.Contains(generated, `respond "Site is online"`) {
			t.Fatal("static site response missing")
		}
		if !enabled {
			if strings.Contains(generated, "output file") {
				t.Fatal("disabled logging generated a file writer")
			}
			continue
		}
		for _, domain := range []string{"static.example.com", "proxy.example.com", "route.example.com"} {
			if strings.Count(generated, "/data/access/"+domain+".json") != 1 {
				t.Fatalf("missing or duplicate access log for %s", domain)
			}
		}
		for _, field := range []string{"request>headers>Cookie", "request>headers>X-Csrf-Token", "request>headers>Authorization", "request>headers>Proxy-Authorization", "request>headers>X-Api-Key", "request>headers>Referer", "resp_headers>Set-Cookie", "resp_headers>Location"} {
			if strings.Count(generated, field+" delete") != 3 {
				t.Fatalf("missing filter for %s", field)
			}
		}
		if strings.Count(generated, `request>uri regexp "[?].*$" ""`) != 3 {
			t.Fatal("missing query string filter")
		}
	}
}
