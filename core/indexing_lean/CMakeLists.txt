cmake_minimum_required(VERSION 3.10)
project(pmet_indexing_lean C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_C_FLAGS_RELEASE "-O3 -DNDEBUG")

find_package(Threads REQUIRED)

add_executable(pmet_index_c
  src/index.c
  src/main.c
  src/motif.c
  src/output.c
  src/pssm.c
  src/sequences.c
  src/stats.c
  src/util.c
)
# -ffp-contract=off: no fused multiply-add, so arm64 and x86_64 round alike.
target_compile_options(pmet_index_c PRIVATE -Wall -Wextra -ffp-contract=off)
target_compile_definitions(pmet_index_c PRIVATE _DEFAULT_SOURCE _DARWIN_C_SOURCE)
target_link_libraries(pmet_index_c PRIVATE Threads::Threads m)

install(TARGETS pmet_index_c RUNTIME DESTINATION bin)
