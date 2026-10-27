UUID = glazewm@erickwinz.github.io
INSTALL_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install test check clean

all: schemas

schemas:
	glib-compile-schemas extension/schemas/

install: schemas
	mkdir -p $(INSTALL_DIR)
	cp -r extension/* $(INSTALL_DIR)/
	glib-compile-schemas $(INSTALL_DIR)/schemas/
	mkdir -p $(HOME)/.local/share/glib-2.0/schemas
	cp extension/schemas/*.xml $(HOME)/.local/share/glib-2.0/schemas/
	glib-compile-schemas $(HOME)/.local/share/glib-2.0/schemas/

test: schemas
	node --test tests/*.js

check:
	node --input-type=module --check < extension/extension.js
	node --check extension/src/*.js

clean:
	rm -f extension/schemas/gschemas.compiled
