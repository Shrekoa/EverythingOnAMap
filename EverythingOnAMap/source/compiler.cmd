@echo off
rem Needs g++ (w64devkit 2.12.1) in the PATH. Run from the root folder with this relative path: the path is part of
rem what the compiler uses, so another one gives the same program with a few different bytes.
cd /d "%~dp0.."
g++ -std=c++20 -O2 -shared -static -s -Wall -Wno-cast-function-type -o EverythingOnAMap.dll source/everythingonamap.cpp -ladvapi32
