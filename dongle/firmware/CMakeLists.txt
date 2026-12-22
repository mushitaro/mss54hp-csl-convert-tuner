cmake_minimum_required(VERSION 3.16.0)
# Without this ESP-IDF names the image after whatever git tag is nearest. Same number as FIRMWARE in src/main.c.
set(PROJECT_VER "0.1.0")
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(tuner_ble_dongle)
