package main

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

func tell(text string) {
	title, _ := syscall.UTF16PtrFromString("ChessBit")
	body, _ := syscall.UTF16PtrFromString(text)
	box := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
	box.Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), 0x30)
}

func findPython() string {
	var places []string
	for _, folder := range filepath.SplitList(os.Getenv("PATH")) {
		if !strings.Contains(folder, "WindowsApps") {
			places = append(places, filepath.Join(folder, "pythonw.exe"))
		}
	}
	for _, root := range []string{os.Getenv("LocalAppData") + `\Programs\Python`, os.Getenv("ProgramFiles")} {
		found, _ := filepath.Glob(root + `\Python3*\pythonw.exe`)
		for i := len(found) - 1; i >= 0; i-- {
			places = append(places, found[i])
		}
	}
	places = append(places, os.Getenv("LocalAppData")+`\Microsoft\WindowsApps\pythonw.exe`)
	for _, place := range places {
		if _, err := os.Lstat(place); err == nil && filepath.IsAbs(place) {
			return place
		}
	}
	return ""
}

func main() {
	self, err := os.Executable()
	if err != nil {
		tell("ChessBit could not find its own folder.")
		return
	}
	script := filepath.Join(filepath.Dir(self), "chessbit.py")
	if _, err := os.Stat(script); err != nil {
		tell("Keep chessbit.exe in the same folder as chessbit.py. For the desktop, make a shortcut to it instead of moving it.")
		return
	}
	python := findPython()
	if python == "" {
		tell("ChessBit needs Python 3.8 or newer. Install it from python.org, then open ChessBit again.")
		return
	}
	var problem bytes.Buffer
	run := exec.Command(python, append([]string{script}, os.Args[1:]...)...)
	run.Dir = filepath.Dir(self)
	run.Stderr = &problem
	if err := run.Run(); err != nil {
		lines := strings.Split(strings.TrimSpace(problem.String()), "\n")
		tell("ChessBit stopped because of a problem.\n\n" + lines[len(lines)-1] + "\n" + err.Error())
	}
}
