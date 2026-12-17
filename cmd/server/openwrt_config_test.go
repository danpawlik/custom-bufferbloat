package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const openwrtHarness = `
config_load() { :; }
config_get() {
    value=$(printenv "TEST_$3") || value=$4
    export "$1=$value"
}
procd_open_instance() { :; }
procd_close_instance() { :; }
procd_set_param() { if [ "$1" = command ]; then shift; printf '%s\n' "$@"; fi; }
procd_add_reload_trigger() { printf 'reload:%s\n' "$1"; }
. "$1"
start_service || exit $?
service_triggers
`

func runOpenWrtInit(t *testing.T, init string, settings map[string]string) (string, string, error) {
	t.Helper()
	env := make([]string, 0, len(os.Environ())+len(settings))
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "TEST_") {
			env = append(env, kv)
		}
	}
	for k, v := range settings {
		env = append(env, "TEST_"+k+"="+v)
	}
	cmd := exec.Command("sh", "-c", openwrtHarness, "test", init)
	cmd.Env = env
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return stdout.String(), stderr.String(), err
}

func TestOpenWrtConfig(t *testing.T) {
	root := filepath.Join("..", "..")
	init := filepath.Join(root, "bufferbloat-test", "files", "etc", "init.d", "bufferbloat-test")

	stdout, stderr, err := runOpenWrtInit(t, init, nil)
	if err != nil {
		t.Fatalf("defaults failed: %v: %s", err, stderr)
	}
	wantDefaults := []string{
		"/usr/bin/bufferbloat-test", "-listen", ":8080", "-udp-listen", "",
		"-max-concurrent", "1", "-download-streams", "4", "-upload-streams", "2",
		"-lock-ttl", "90s", "reload:bufferbloat-test",
	}
	if got := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n"); strings.Join(got, "\n") != strings.Join(wantDefaults, "\n") {
		t.Fatalf("defaults = %q, want %q", got, wantDefaults)
	}

	stdout, stderr, err = runOpenWrtInit(t, init, map[string]string{
		"listen":           "[::1]:9090",
		"udp_listen":       "[::1]:8081",
		"max_concurrent":   "2",
		"download_streams": "5",
		"upload_streams":   "3",
		"lock_ttl":         "120",
	})
	if err != nil {
		t.Fatalf("overrides failed: %v: %s", err, stderr)
	}
	got := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n")
	wantOverrides := []string{
		"/usr/bin/bufferbloat-test", "-listen", "[::1]:9090", "-udp-listen", "[::1]:8081",
		"-max-concurrent", "2", "-download-streams", "5", "-upload-streams", "3",
		"-lock-ttl", "120s", "reload:bufferbloat-test",
	}
	if strings.Join(got, "\n") != strings.Join(wantOverrides, "\n") {
		t.Fatalf("overrides = %q, want %q", got, wantOverrides)
	}

	// Values must remain single arguments, never shell commands or extra flags.
	stdout, _, err = runOpenWrtInit(t, init, map[string]string{
		"listen": ":8080 -max-concurrent 99; echo unexpected",
	})
	if err != nil {
		t.Fatalf("quoted value failed: %v", err)
	}
	lines := strings.Split(strings.TrimSuffix(stdout, "\n"), "\n")
	if len(lines) < 3 || lines[2] != ":8080 -max-concurrent 99; echo unexpected" {
		t.Fatalf("quoted listen arg = %q", lines)
	}

	invalid := []string{"0", "-1", "abc", "90s", "1 2", "01", ""}
	for _, option := range []string{"max_concurrent", "download_streams", "upload_streams", "lock_ttl"} {
		for _, value := range invalid {
			stdout, _, err := runOpenWrtInit(t, init, map[string]string{option: value})
			if err == nil || stdout != "" {
				t.Fatalf("%s=%q: err=%v stdout=%q", option, value, err, stdout)
			}
		}
	}
	for _, value := range []string{"86401", "99999999999999999999"} {
		stdout, _, err := runOpenWrtInit(t, init, map[string]string{"lock_ttl": value})
		if err == nil || stdout != "" {
			t.Fatalf("lock_ttl=%q: err=%v stdout=%q", value, err, stdout)
		}
	}

	makefile, err := os.ReadFile(filepath.Join(root, "bufferbloat-test", "Makefile"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"define Package/bufferbloat-test/conffiles\n/etc/config/bufferbloat-test",
		"$(INSTALL_CONF) ./files/etc/config/bufferbloat-test $(1)/etc/config/bufferbloat-test",
	} {
		if !strings.Contains(string(makefile), want) {
			t.Fatalf("Makefile missing %q", want)
		}
	}
}
