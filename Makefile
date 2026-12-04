PY ?= $(HOME)/.venvs/kawasaki-dashboard/bin/python

.PHONY: setup synthetic data validate test build dev e2e

setup:            ## 依存関係を入れる
	python3.12 -m venv $(HOME)/.venvs/kawasaki-dashboard
	$(PY) -m pip install -q -r pipeline/requirements.txt
	npm install

synthetic:        ## 合成データで静的ファイルを作る(フェーズ1〜3)
	$(PY) -m pipeline.fetch.estat_boundaries
	$(PY) -m pipeline.build.synthetic
	$(PY) -m pipeline.build.build --supply synthetic
	npm run validate:data

data:             ## 実データで静的ファイルを作る(取得→整形→出力→品質レポート)
	$(PY) -m pipeline.run_data
	npm run validate:data

validate:
	npm run validate:data

test:
	npm test
	$(PY) -m pytest pipeline -q

build:
	npm run build

dev:
	npm run dev
