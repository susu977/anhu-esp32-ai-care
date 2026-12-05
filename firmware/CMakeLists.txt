# The following lines of boilerplate have to be in your project's
# CMakeLists in this exact order for cmake to work correctly
cmake_minimum_required(VERSION 3.16)

# Add this line to disable the specific warning
add_compile_options(-Wno-missing-field-initializers)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
# "Trim" the build. Include the minimal set of components, main, and anything it depends on.
idf_build_set_property(MINIMAL_BUILD ON)

set(PROJECT_VER "2.2.3")
project(xiaozhi)

# Some prebuilt components pass "-L <directory>" as a raw linker argument.
# CMake splits it when the project path contains spaces. Preserve the component
# archives and use CMake's directory handling so Windows quoting is correct.
foreach(component IN ITEMS espressif__esp_audio_codec espressif__esp_audio_effects espressif__esp_image_effects)
    set(component_target "__idf_${component}")
    if(TARGET ${component_target})
        foreach(link_property IN ITEMS LINK_LIBRARIES INTERFACE_LINK_LIBRARIES)
            get_target_property(link_items ${component_target} ${link_property})
            if(link_items)
                set(clean_link_items "")
                foreach(link_item IN LISTS link_items)
                    if(link_item MATCHES "^-L (.+)$")
                        target_link_directories(${component_target} INTERFACE "${CMAKE_MATCH_1}")
                    else()
                        list(APPEND clean_link_items "${link_item}")
                    endif()
                endforeach()
                set_property(TARGET ${component_target} PROPERTY ${link_property} "${clean_link_items}")
            endif()
        endforeach()
    endif()
endforeach()
